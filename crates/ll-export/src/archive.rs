//! Minimal ZIP reader and writer: deflate-compressed entries, ZIP64 only where
//! a size or offset does not fit 32 bits.

use miniz_oxide::deflate::compress_to_vec;
use miniz_oxide::inflate::decompress_to_vec_with_limit;

pub struct ZipEntry<'a> {
    pub name: &'a str,
    pub data: &'a [u8],
}

const LEVEL: u8 = 1;
const METHOD_DEFLATE: u16 = 8;
const VERSION_20: u16 = 20;
const VERSION_45: u16 = 45;
const FLAG_UTF8: u16 = 1 << 11;
// 1980-01-01 00:00 keeps output byte-for-byte deterministic.
const DOS_TIME: u16 = 0;
const DOS_DATE: u16 = (1 << 5) | 1;
const U32_MAX: u64 = u32::MAX as u64;

struct Written {
    name: Vec<u8>,
    crc: u32,
    compressed: u64,
    uncompressed: u64,
    offset: u64,
}

pub fn write_zip(entries: &[ZipEntry]) -> Vec<u8> {
    write_zip_impl(entries, false)
}

fn push16(out: &mut Vec<u8>, v: u16) {
    out.extend_from_slice(&v.to_le_bytes());
}
fn push32(out: &mut Vec<u8>, v: u32) {
    out.extend_from_slice(&v.to_le_bytes());
}
fn push64(out: &mut Vec<u8>, v: u64) {
    out.extend_from_slice(&v.to_le_bytes());
}
fn clamp32(v: u64, zip64: bool) -> u32 {
    if zip64 { u32::MAX } else { v as u32 }
}

fn write_zip_impl(entries: &[ZipEntry], force_zip64: bool) -> Vec<u8> {
    let mut out = Vec::new();
    let mut written = Vec::with_capacity(entries.len());
    for e in entries {
        let body = compress_to_vec(e.data, LEVEL);
        let w = Written {
            name: e.name.as_bytes().to_vec(),
            crc: crc32fast::hash(e.data),
            compressed: body.len() as u64,
            uncompressed: e.data.len() as u64,
            offset: out.len() as u64,
        };
        let zip64 = force_zip64 || w.compressed >= U32_MAX || w.uncompressed >= U32_MAX;
        out.reserve(30 + w.name.len() + 20 + body.len());
        push32(&mut out, 0x0403_4b50);
        push16(&mut out, if zip64 { VERSION_45 } else { VERSION_20 });
        push16(&mut out, FLAG_UTF8);
        push16(&mut out, METHOD_DEFLATE);
        push16(&mut out, DOS_TIME);
        push16(&mut out, DOS_DATE);
        push32(&mut out, w.crc);
        push32(&mut out, clamp32(w.compressed, zip64));
        push32(&mut out, clamp32(w.uncompressed, zip64));
        push16(&mut out, w.name.len() as u16);
        push16(&mut out, if zip64 { 20 } else { 0 });
        out.extend_from_slice(&w.name);
        if zip64 {
            push16(&mut out, 0x0001);
            push16(&mut out, 16);
            push64(&mut out, w.uncompressed);
            push64(&mut out, w.compressed);
        }
        out.extend_from_slice(&body);
        written.push(w);
    }

    let cd_offset = out.len() as u64;
    for w in &written {
        let zip64 = force_zip64
            || w.compressed >= U32_MAX
            || w.uncompressed >= U32_MAX
            || w.offset >= U32_MAX;
        let version = if zip64 { VERSION_45 } else { VERSION_20 };
        push32(&mut out, 0x0201_4b50);
        push16(&mut out, version);
        push16(&mut out, version);
        push16(&mut out, FLAG_UTF8);
        push16(&mut out, METHOD_DEFLATE);
        push16(&mut out, DOS_TIME);
        push16(&mut out, DOS_DATE);
        push32(&mut out, w.crc);
        push32(&mut out, clamp32(w.compressed, zip64));
        push32(&mut out, clamp32(w.uncompressed, zip64));
        push16(&mut out, w.name.len() as u16);
        push16(&mut out, if zip64 { 28 } else { 0 });
        push16(&mut out, 0); // comment length
        push16(&mut out, 0); // disk number start
        push16(&mut out, 0); // internal attributes
        push32(&mut out, 0); // external attributes
        push32(&mut out, clamp32(w.offset, zip64));
        out.extend_from_slice(&w.name);
        if zip64 {
            push16(&mut out, 0x0001);
            push16(&mut out, 24);
            push64(&mut out, w.uncompressed);
            push64(&mut out, w.compressed);
            push64(&mut out, w.offset);
        }
    }
    let cd_size = out.len() as u64 - cd_offset;
    let count = written.len() as u64;

    let zip64_end = force_zip64 || cd_offset >= U32_MAX || cd_size >= U32_MAX || count >= 0xFFFF;
    if zip64_end {
        let record_offset = out.len() as u64;
        push32(&mut out, 0x0606_4b50);
        push64(&mut out, 44); // size of the remaining record
        push16(&mut out, VERSION_45);
        push16(&mut out, VERSION_45);
        push32(&mut out, 0); // this disk
        push32(&mut out, 0); // disk with central directory
        push64(&mut out, count);
        push64(&mut out, count);
        push64(&mut out, cd_size);
        push64(&mut out, cd_offset);
        push32(&mut out, 0x0706_4b50);
        push32(&mut out, 0);
        push64(&mut out, record_offset);
        push32(&mut out, 1); // total disks
    }
    let count16 = if zip64_end { 0xFFFF } else { count as u16 };
    push32(&mut out, 0x0605_4b50);
    push16(&mut out, 0);
    push16(&mut out, 0);
    push16(&mut out, count16);
    push16(&mut out, count16);
    push32(&mut out, clamp32(cd_size, zip64_end));
    push32(&mut out, clamp32(cd_offset, zip64_end));
    push16(&mut out, 0); // comment length
    out
}

/// Why an archive could not be read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ZipError(pub String);

impl std::fmt::Display for ZipError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "not a readable archive: {}", self.0)
    }
}

impl std::error::Error for ZipError {}

fn err(msg: &str) -> ZipError {
    ZipError(msg.to_string())
}

fn rd16(b: &[u8], at: usize) -> Result<u16, ZipError> {
    b.get(at..at + 2)
        .map(|s| u16::from_le_bytes([s[0], s[1]]))
        .ok_or_else(|| err("truncated"))
}
fn rd32(b: &[u8], at: usize) -> Result<u32, ZipError> {
    b.get(at..at + 4)
        .map(|s| u32::from_le_bytes([s[0], s[1], s[2], s[3]]))
        .ok_or_else(|| err("truncated"))
}
fn rd64(b: &[u8], at: usize) -> Result<u64, ZipError> {
    b.get(at..at + 8)
        .map(|s| u64::from_le_bytes(s.try_into().unwrap()))
        .ok_or_else(|| err("truncated"))
}

/// Upper bound on the inflated size of any single entry.
pub const MAX_ENTRY_BYTES: usize = 1 << 30;

/// Reads every file of a ZIP archive (stored or deflated entries, ZIP64
/// sizes), checking each CRC.
pub fn read_zip(bytes: &[u8]) -> Result<Vec<(String, Vec<u8>)>, ZipError> {
    // The end record sits within the last 64 KiB + 22 bytes (comment limit).
    let lowest = bytes.len().saturating_sub(22 + 0xFFFF);
    let eocd = (lowest..=bytes.len().saturating_sub(22))
        .rev()
        .find(|&i| rd32(bytes, i) == Ok(0x0605_4b50))
        .ok_or_else(|| err("no end of central directory"))?;
    let mut count = rd16(bytes, eocd + 10)? as u64;
    let mut cd_offset = rd32(bytes, eocd + 16)? as u64;
    if eocd >= 20 && rd32(bytes, eocd - 20) == Ok(0x0706_4b50) {
        let record = rd64(bytes, eocd - 12)? as usize;
        if rd32(bytes, record)? != 0x0606_4b50 {
            return Err(err("bad ZIP64 end record"));
        }
        count = rd64(bytes, record + 32)?;
        cd_offset = rd64(bytes, record + 48)?;
    }
    let mut files = Vec::new();
    let mut at = usize::try_from(cd_offset).map_err(|_| err("offset too large"))?;
    for _ in 0..count {
        if rd32(bytes, at)? != 0x0201_4b50 {
            return Err(err("bad central directory entry"));
        }
        let method = rd16(bytes, at + 10)?;
        let crc = rd32(bytes, at + 16)?;
        let mut compressed = rd32(bytes, at + 20)? as u64;
        let mut uncompressed = rd32(bytes, at + 24)? as u64;
        let name_len = rd16(bytes, at + 28)? as usize;
        let extra_len = rd16(bytes, at + 30)? as usize;
        let comment_len = rd16(bytes, at + 32)? as usize;
        let mut offset = rd32(bytes, at + 42)? as u64;
        let name = bytes
            .get(at + 46..at + 46 + name_len)
            .ok_or_else(|| err("truncated name"))?;
        let name = String::from_utf8_lossy(name).into_owned();
        // ZIP64 extra field: only the saturated values are present, in order.
        let mut e = at + 46 + name_len;
        let extra_end = e + extra_len;
        while e + 4 <= extra_end {
            let (id, size) = (rd16(bytes, e)?, rd16(bytes, e + 2)? as usize);
            if id == 0x0001 {
                let mut p = e + 4;
                for v in [&mut uncompressed, &mut compressed, &mut offset] {
                    if *v == U32_MAX && p + 8 <= e + 4 + size {
                        *v = rd64(bytes, p)?;
                        p += 8;
                    }
                }
            }
            e += 4 + size;
        }
        at = extra_end + comment_len;

        let local = usize::try_from(offset).map_err(|_| err("offset too large"))?;
        if rd32(bytes, local)? != 0x0403_4b50 {
            return Err(err("bad local header"));
        }
        let start =
            local + 30 + rd16(bytes, local + 26)? as usize + rd16(bytes, local + 28)? as usize;
        let end = usize::try_from(compressed)
            .ok()
            .and_then(|c| start.checked_add(c))
            .ok_or_else(|| err("entry too large"))?;
        let body = bytes
            .get(start..end)
            .ok_or_else(|| err("truncated entry"))?;
        if uncompressed > MAX_ENTRY_BYTES as u64 {
            return Err(err("entry too large"));
        }
        let data = match method {
            0 => body.to_vec(),
            METHOD_DEFLATE => decompress_to_vec_with_limit(body, uncompressed as usize)
                .map_err(|_| err("corrupt compressed data"))?,
            _ => return Err(err("unsupported compression method")),
        };
        if data.len() as u64 != uncompressed || crc32fast::hash(&data) != crc {
            return Err(err("checksum mismatch"));
        }
        files.push((name, data));
    }
    Ok(files)
}
#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Cursor, Read};

    fn read_all(bytes: Vec<u8>) -> Vec<(String, Vec<u8>)> {
        let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).unwrap();
        (0..archive.len())
            .map(|i| {
                let mut f = archive.by_index(i).unwrap();
                let mut data = Vec::new();
                f.read_to_end(&mut data).unwrap();
                (f.name().unwrap().to_string(), data)
            })
            .collect()
    }

    #[test]
    fn round_trips_with_and_without_zip64() {
        let big: Vec<u8> = (0..100_000u32).map(|i| (i % 251) as u8).collect();
        let entries = [
            ZipEntry {
                name: "a.txt",
                data: b"hello",
            },
            ZipEntry {
                name: "dir/empty",
                data: b"",
            },
            ZipEntry {
                name: "dir/big.bin",
                data: &big,
            },
        ];
        for force in [false, true] {
            let files = read_all(write_zip_impl(&entries, force));
            assert_eq!(files.len(), 3, "zip64 = {force}");
            for (f, e) in files.iter().zip(&entries) {
                assert_eq!(f.0, e.name);
                assert_eq!(f.1, e.data);
            }
            let ours = read_zip(&write_zip_impl(&entries, force)).unwrap();
            assert_eq!(ours.len(), 3);
            for (f, e) in ours.iter().zip(&entries) {
                assert_eq!((f.0.as_str(), f.1.as_slice()), (e.name, e.data));
            }
        }
    }

    #[test]
    fn reads_archives_from_other_writers_and_rejects_damage() {
        use std::io::Write;
        let mut buf = Cursor::new(Vec::new());
        {
            let mut z = zip::ZipWriter::new(&mut buf);
            let stored = zip::write::SimpleFileOptions::default()
                .compression_method(zip::CompressionMethod::Stored);
            z.start_file("project.json", stored).unwrap();
            z.write_all(b"{\"version\":1}").unwrap();
            z.start_file("image/photo.png", zip::write::SimpleFileOptions::default())
                .unwrap();
            z.write_all(&[7u8; 5000]).unwrap();
            z.finish().unwrap();
        }
        let bytes = buf.into_inner();
        let files = read_zip(&bytes).unwrap();
        assert_eq!(
            files[0],
            ("project.json".into(), b"{\"version\":1}".to_vec())
        );
        assert_eq!(files[1].1, vec![7u8; 5000]);

        let mut damaged = write_zip(&[ZipEntry {
            name: "a",
            data: b"hello hello hello",
        }]);
        damaged[32] ^= 0xFF;
        assert!(read_zip(&damaged).is_err());
        assert!(read_zip(b"not a zip").is_err());
        assert!(read_zip(&[]).is_err());
    }
}
