//! Minimal ZIP writer: deflate-compressed entries, ZIP64 only where a size or
//! offset does not fit 32 bits.

use miniz_oxide::deflate::compress_to_vec;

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
        }
    }
}
