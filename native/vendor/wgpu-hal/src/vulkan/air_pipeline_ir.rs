pub(super) fn air_ir_buffer_total(used: usize, sizes: &[usize]) -> Result<usize, String> {
    if sizes.len() > 32 {
        return Err("Internal representation count exceeds 32".into());
    }
    sizes.iter().try_fold(used, |total, size| {
        total.checked_add(*size).filter(|&n| n <= 16 * 1024 * 1024)
            .ok_or_else(|| "Internal representation buffers exceed 16 MiB".into())
    })
}

pub(super) fn air_ir_text(bytes: &[u8]) -> Result<&str, String> {
    let content = bytes.strip_suffix(&[0]).ok_or("Internal representation text lacks trailing NUL")?;
    if content.contains(&0) {
        return Err("Internal representation text contains interior NUL".into());
    }
    std::str::from_utf8(content).map_err(|error| format!("Internal representation UTF-8: {error}"))
}

pub(super) fn air_ir_name(chars: &[std::os::raw::c_char]) -> Result<String, String> {
    let end = chars.iter().position(|&c| c == 0).ok_or("Internal representation metadata lacks NUL")?;
    let bytes: Vec<u8> = chars[..end].iter().map(|&c| c as u8).collect();
    String::from_utf8(bytes).map_err(|error| format!("Internal representation metadata UTF-8: {error}"))
}

#[cfg(test)]
mod air_internal_representation_tests {
    use super::{air_ir_buffer_total, air_ir_name, air_ir_text};

    #[test]
    fn buffer_limits_include_all_executables_and_overflow() {
        let limit = 16 * 1024 * 1024;
        assert_eq!(air_ir_buffer_total(0, &[limit]).unwrap(), limit);
        assert_eq!(air_ir_buffer_total(7, &[3, 4]).unwrap(), 14);
        assert!(air_ir_buffer_total(limit, &[1]).is_err());
        assert!(air_ir_buffer_total(usize::MAX, &[1]).is_err());
        assert!(air_ir_buffer_total(0, &[0; 33]).is_err());
        assert!(air_ir_buffer_total(0, &[0; 32]).is_ok());
    }

    #[test]
    fn text_is_complete_utf8_not_lossy_or_truncated() {
        assert_eq!(air_ir_text(b"\0").unwrap(), "");
        assert_eq!(air_ir_text(b"line one\nline two\0").unwrap(), "line one\nline two");
        assert_eq!(air_ir_text(&[0xc3, 0xa9, 0]).unwrap(), "\u{e9}");
        for bytes in [&b""[..], &b"missing NUL"[..], &[0xff, 0][..], &b"a\0b\0"[..]] {
            assert!(air_ir_text(bytes).is_err());
        }
    }

    #[test]
    fn metadata_requires_utf8_and_terminator() {
        assert_eq!(air_ir_name(&[65, 0, 66]).unwrap(), "A");
        assert!(air_ir_name(&[65]).is_err());
        assert!(air_ir_name(&[0xffu8 as std::os::raw::c_char, 0]).is_err());
    }
}
