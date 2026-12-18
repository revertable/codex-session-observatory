//! On-demand attachment extraction into a bounded, app-owned cache.
use crate::message_access::{Envelope, Part, attachment_access, fingerprint};
use std::{
    fs,
    io::{self, BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    time::{Duration, SystemTime},
};

pub const MAX_IMAGE_BYTES: usize = 32 * 1024 * 1024;
pub const MAX_CACHE_BYTES: u64 = 256 * 1024 * 1024;
pub const CACHE_TTL: Duration = Duration::from_secs(7 * 24 * 60 * 60);

#[derive(Debug)]
pub struct PreparedImage {
    pub path: PathBuf,
    pub reused: bool,
    pub from_embedded: bool,
}

fn invalid(message: &str) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidData, message)
}

pub fn prepare_image(
    source: &Path,
    source_line: usize,
    part_index: usize,
    expected: &str,
    cache: &Path,
) -> io::Result<PreparedImage> {
    let inspection =
        crate::inspection::inspect_reader(crate::session::source::open_reader(source)?)?;
    if inspection.classification != crate::inspection::SessionClassification::Unclassified {
        return Err(invalid("Images are unavailable for specialized sessions"));
    }
    if source_line == 0 {
        return Err(invalid("Invalid attachment location"));
    }
    let mut reader = BufReader::new(crate::session::source::open_reader(source)?);
    let mut line = String::new();
    for _ in 0..source_line {
        line.clear();
        if reader
            .by_ref()
            .take(128 * 1024 * 1024)
            .read_line(&mut line)?
            == 0
            || !line.ends_with('\n') && line.len() >= 128 * 1024 * 1024
        {
            return Err(invalid(
                "Attachment source is missing or exceeds the read limit",
            ));
        }
    }
    let access = attachment_access(&line, source_line)
        .ok_or_else(|| invalid("Attachment source has changed"))?;
    let image = access
        .images
        .iter()
        .find(|image| image.part_index == part_index && image.fingerprint == expected)
        .ok_or_else(|| invalid("Attachment source has changed; refresh the session"))?;
    let envelope: Envelope =
        serde_json::from_str(&line).map_err(|_| invalid("Invalid attachment source"))?;
    let parts: Vec<Part> = serde_json::from_str(
        envelope
            .payload
            .and_then(|p| p.content)
            .ok_or_else(|| invalid("Missing image content"))?
            .get(),
    )
    .map_err(|_| invalid("Invalid image content"))?;
    if let Some(url) = parts.get(part_index).and_then(|part| part.image_url) {
        let embedded = (|| {
            let url: String =
                serde_json::from_str(url.get()).map_err(|_| invalid("Invalid image data URL"))?;
            let (header, encoded) = url
                .split_once(',')
                .ok_or_else(|| invalid("Missing embedded image data"))?;
            if !matches!(
                header,
                "data:image/png;base64"
                    | "data:image/jpeg;base64"
                    | "data:image/gif;base64"
                    | "data:image/webp;base64"
            ) {
                return Err(invalid("Unsupported embedded image type"));
            }
            let bytes = decode_base64(encoded)?;
            let extension = image_extension(&bytes)
                .ok_or_else(|| invalid("Damaged or unsupported embedded image"))?;
            if header.split(';').next()
                != Some(match extension {
                    "png" => "data:image/png",
                    "jpg" => "data:image/jpeg",
                    "gif" => "data:image/gif",
                    _ => "data:image/webp",
                })
            {
                return Err(invalid("Image type does not match its data"));
            }
            cache_image(&bytes, extension, cache)
        })();
        match embedded {
            Ok(result) => return Ok(result),
            Err(error) => {
                return local_image(&image.local_path).map_err(|_| {
                    invalid(&format!(
                        "Embedded image unavailable ({error}); local image is also unavailable"
                    ))
                });
            }
        }
    }
    local_image(&image.local_path)
}

fn image_extension(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("png")
    } else if bytes.starts_with(b"\xff\xd8\xff") {
        Some("jpg")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("gif")
    } else if bytes.starts_with(b"RIFF") && bytes.get(8..12) == Some(b"WEBP") {
        Some("webp")
    } else {
        None
    }
}

fn local_image(path: &str) -> io::Result<PreparedImage> {
    if path.starts_with("\\\\") || path.starts_with("//") || !Path::new(path).is_absolute() {
        return Err(invalid("Only local absolute image paths are supported"));
    }
    let path = fs::canonicalize(path)?;
    let extension = path
        .extension()
        .and_then(|s| s.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if !matches!(extension.as_str(), "png" | "jpg" | "jpeg" | "gif" | "webp") {
        return Err(invalid("Unsupported local image extension"));
    }
    let mut file = fs::File::open(&path)?;
    if !file.metadata()?.is_file() || file.metadata()?.len() > MAX_IMAGE_BYTES as u64 {
        return Err(invalid("Local image exceeds the size limit"));
    }
    let mut signature = [0; 12];
    let length = file.read(&mut signature)?;
    let actual =
        image_extension(&signature[..length]).ok_or_else(|| invalid("Damaged local image"))?;
    if actual != extension && !(actual == "jpg" && extension == "jpeg") {
        return Err(invalid("Local image type does not match its extension"));
    }
    Ok(PreparedImage {
        path,
        reused: false,
        from_embedded: false,
    })
}

fn decode_base64(encoded: &str) -> io::Result<Vec<u8>> {
    if encoded.len() > MAX_IMAGE_BYTES.div_ceil(3) * 4 || encoded.len() % 4 != 0 {
        return Err(invalid("Embedded image is too large or malformed"));
    }
    let mut bytes = Vec::with_capacity(encoded.len() / 4 * 3);
    for (index, group) in encoded.as_bytes().chunks_exact(4).enumerate() {
        let mut values = [0u8; 4];
        let padding = if group[2] == b'=' {
            2
        } else if group[3] == b'=' {
            1
        } else {
            0
        };
        if padding == 2 && group[3] != b'=' {
            return Err(invalid("Invalid Base64 padding"));
        }
        if padding > 0 && index + 1 != encoded.len() / 4 {
            return Err(invalid("Invalid Base64 padding"));
        }
        for i in 0..4 {
            values[i] = match group[i] {
                b'A'..=b'Z' => group[i] - b'A',
                b'a'..=b'z' => group[i] - b'a' + 26,
                b'0'..=b'9' => group[i] - b'0' + 52,
                b'+' => 62,
                b'/' => 63,
                b'=' if i >= 4 - padding => 0,
                _ => return Err(invalid("Invalid Base64 image data")),
            };
        }
        if padding == 2 && values[1] & 15 != 0 || padding == 1 && values[2] & 3 != 0 {
            return Err(invalid("Invalid Base64 tail bits"));
        }
        bytes.push(values[0] << 2 | values[1] >> 4);
        if padding < 2 {
            bytes.push(values[1] << 4 | values[2] >> 2);
        }
        if padding == 0 {
            bytes.push(values[2] << 6 | values[3]);
        }
    }
    if bytes.len() > MAX_IMAGE_BYTES {
        return Err(invalid("Embedded image exceeds the size limit"));
    }
    Ok(bytes)
}

/// Never follows links or recursively deletes directories. Only cache-owned files
/// participate in expiry and oldest-created eviction. TTL is not extended by reuse.
pub fn cleanup_cache(cache: &Path, incoming: u64) -> io::Result<()> {
    fs::create_dir_all(cache)?;
    if fs::symlink_metadata(cache)?.file_type().is_symlink() {
        return Err(invalid("Image cache must not be a symbolic link"));
    }
    let mut retained = Vec::new();
    let now = SystemTime::now();
    for entry in fs::read_dir(cache)? {
        let entry = entry?;
        if !entry.file_name().to_string_lossy().starts_with("image-")
            || !entry.file_type()?.is_file()
        {
            continue;
        }
        let meta = entry.metadata()?;
        let modified = meta.modified()?;
        if now.duration_since(modified).unwrap_or_default() >= CACHE_TTL {
            fs::remove_file(entry.path())?;
        } else {
            retained.push((modified, meta.len(), entry.path()));
        }
    }
    retained.sort_by_key(|(time, _, _)| *time);
    let mut total: u64 = retained.iter().map(|(_, len, _)| len).sum();
    for (_, len, path) in retained {
        if total.saturating_add(incoming) <= MAX_CACHE_BYTES {
            break;
        }
        fs::remove_file(path)?;
        total -= len;
    }
    Ok(())
}

fn cache_image(bytes: &[u8], extension: &str, cache: &Path) -> io::Result<PreparedImage> {
    cleanup_cache(cache, 0)?;
    let path = cache.join(format!("image-{}.{}", fingerprint(bytes), extension));
    if let Ok(meta) = fs::symlink_metadata(&path) {
        if !meta.is_file()
            || meta.file_type().is_symlink()
            || meta.len() != bytes.len() as u64
            || fs::read(&path)? != bytes
        {
            return Err(invalid("Cached image content has changed"));
        }
        return Ok(PreparedImage {
            path,
            reused: true,
            from_embedded: true,
        });
    }
    cleanup_cache(cache, bytes.len() as u64)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)?;
    if let Err(error) = file.write_all(bytes).and_then(|_| file.flush()) {
        drop(file);
        let _ = fs::remove_file(&path);
        return Err(error);
    }
    Ok(PreparedImage {
        path,
        reused: false,
        from_embedded: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decoder_checks_padding_tail_bits_alphabet_and_size() {
        assert_eq!(decode_base64("TQ==").unwrap(), b"M");
        assert_eq!(decode_base64("TWE=").unwrap(), b"Ma");
        assert_eq!(decode_base64("TWFu").unwrap(), b"Man");
        for malformed in [
            "TQ=", "TQ=A", "T===", "TR==", "TWF=", "TQ==TQ==", "T Q=", "TQ__",
        ] {
            assert!(decode_base64(malformed).is_err(), "{malformed}");
        }
        assert!(decode_base64(&"A".repeat(MAX_IMAGE_BYTES.div_ceil(3) * 4 + 4)).is_err());
    }
}
