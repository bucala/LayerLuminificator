pub const STL_HEADER_LEN: usize = 80;
const TRIANGLE_RECORD: usize = 50;

pub fn binary_stl_size(triangles: usize) -> usize {
    STL_HEADER_LEN + 4 + TRIANGLE_RECORD * triangles
}

/// Writes a binary STL with per-facet normals computed from the winding.
///
/// `header` is truncated to 80 bytes. Headers starting with "solid" are
/// prefixed so readers do not mistake the file for ASCII STL.
pub fn write_binary_stl(positions: &[f32], indices: &[u32], header: &str) -> Vec<u8> {
    let triangles = indices.len() / 3;
    let mut out = Vec::with_capacity(binary_stl_size(triangles));
    let mut head = [b' '; STL_HEADER_LEN];
    let text = if header.trim_start().starts_with("solid") {
        format!("binary {header}")
    } else {
        header.to_string()
    };
    let n = text.len().min(STL_HEADER_LEN);
    head[..n].copy_from_slice(&text.as_bytes()[..n]);
    out.extend_from_slice(&head);
    out.extend_from_slice(&(triangles as u32).to_le_bytes());

    let vertex = |i: u32| {
        let k = i as usize * 3;
        [positions[k], positions[k + 1], positions[k + 2]]
    };
    for t in indices.as_chunks::<3>().0 {
        let (a, b, c) = (vertex(t[0]), vertex(t[1]), vertex(t[2]));
        let u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
        let v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
        let mut n = [
            u[1] * v[2] - u[2] * v[1],
            u[2] * v[0] - u[0] * v[2],
            u[0] * v[1] - u[1] * v[0],
        ];
        let len = (n[0] * n[0] + n[1] * n[1] + n[2] * n[2]).sqrt();
        if len > 0.0 {
            n.iter_mut().for_each(|x| *x /= len);
        }
        for p in [n, a, b, c] {
            for x in p {
                out.extend_from_slice(&x.to_le_bytes());
            }
        }
        out.extend_from_slice(&0u16.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_triangle_layout() {
        let pos = [0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0];
        let bytes = write_binary_stl(&pos, &[0, 1, 2], "solid test");
        assert_eq!(bytes.len(), binary_stl_size(1));
        assert!(bytes.starts_with(b"binary solid test"));
        assert_eq!(u32::from_le_bytes(bytes[80..84].try_into().unwrap()), 1);
        let f = |o: usize| f32::from_le_bytes(bytes[o..o + 4].try_into().unwrap());
        assert_eq!([f(84), f(88), f(92)], [0.0, 0.0, 1.0]);
        assert_eq!([f(108), f(112), f(116)], [1.0, 0.0, 0.0]);
        assert_eq!(&bytes[132..134], &[0, 0]);
    }
}
