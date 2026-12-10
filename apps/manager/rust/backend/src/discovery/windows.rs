use std::{
    path::PathBuf,
    ptr::{null, null_mut},
    time::{Duration, Instant},
};
use windows_sys::Win32::{
    Foundation::ERROR_SUCCESS,
    Storage::FileSystem::GetDriveTypeW,
    Storage::FileSystem::GetLogicalDrives,
    System::{
        Registry::{
            HKEY, HKEY_LOCAL_MACHINE, KEY_READ, RRF_NOEXPAND, RRF_RT_REG_EXPAND_SZ, RRF_RT_REG_SZ,
            RegCloseKey, RegEnumKeyExW, RegGetValueW, RegOpenKeyExW,
        },
        WindowsProgramming::DRIVE_FIXED,
    },
};

struct Key(HKEY);

impl Drop for Key {
    fn drop(&mut self) {
        // Only handles opened successfully by Key::open are owned here.
        unsafe { RegCloseKey(self.0) };
    }
}

impl Key {
    fn open(parent: HKEY, name: &[u16]) -> Option<Self> {
        let mut handle = null_mut();
        // All callers supply a NUL-terminated name and a live parent handle.
        let result = unsafe { RegOpenKeyExW(parent, name.as_ptr(), 0, KEY_READ, &mut handle) };
        (result == ERROR_SUCCESS).then(|| Self(handle))
    }

    fn install_path(&self) -> Option<String> {
        let name: Vec<_> = "InstallPath\0".encode_utf16().collect();
        let flags = RRF_RT_REG_SZ | RRF_RT_REG_EXPAND_SZ | RRF_NOEXPAND;
        let mut value = vec![0_u16; 32768];
        let mut bytes = (value.len() * size_of::<u16>()) as u32;
        // RegGetValueW validates the type and receives the full buffer size in bytes.
        let result = unsafe {
            RegGetValueW(
                self.0,
                null(),
                name.as_ptr(),
                flags,
                null_mut(),
                value.as_mut_ptr().cast(),
                &mut bytes,
            )
        };
        if result != ERROR_SUCCESS {
            return None;
        }
        let end = value
            .iter()
            .position(|&unit| unit == 0)
            .unwrap_or(value.len());
        let path = String::from_utf16_lossy(&value[..end]).trim().to_owned();
        (!path.is_empty()).then_some(path)
    }

    fn children(&self, deadline: Instant) -> Vec<Self> {
        let mut children = Vec::new();
        let mut name = [0_u16; 256];
        for index in 0.. {
            if Instant::now() >= deadline {
                break;
            }
            let mut len = name.len() as u32;
            // Registry key names fit in 255 UTF-16 units plus the terminator.
            let result = unsafe {
                RegEnumKeyExW(
                    self.0,
                    index,
                    name.as_mut_ptr(),
                    &mut len,
                    null(),
                    null_mut(),
                    null_mut(),
                    null_mut(),
                )
            };
            if result != ERROR_SUCCESS {
                break;
            }
            name[len as usize] = 0;
            children.extend(Self::open(self.0, &name[..=len as usize]));
        }
        children
    }
}

pub(super) fn registry_paths() -> Vec<String> {
    let mut paths = Vec::new();
    for location in [
        r"SOFTWARE\WOW6432Node\Blizzard Entertainment\World of Warcraft",
        r"SOFTWARE\Blizzard Entertainment\World of Warcraft",
    ] {
        let deadline = Instant::now() + Duration::from_secs(6);
        let name: Vec<_> = location.encode_utf16().chain([0]).collect();
        let mut pending: Vec<_> = Key::open(HKEY_LOCAL_MACHINE, &name).into_iter().collect();
        while let Some(key) = pending.pop() {
            if Instant::now() >= deadline {
                break;
            }
            paths.extend(key.install_path());
            pending.extend(key.children(deadline).into_iter().rev());
        }
    }
    paths
}

pub(super) fn drive_paths() -> Vec<String> {
    let drives = unsafe { GetLogicalDrives() };
    let mut paths = Vec::new();
    for letter in b'A'..=b'Z' {
        let root = format!("{}:\\", char::from(letter));
        let name: Vec<_> = root.encode_utf16().chain([0]).collect();
        // The drive type API expects a NUL-terminated root with a trailing backslash.
        let fixed = drives & (1 << (letter - b'A')) != 0
            && unsafe { GetDriveTypeW(name.as_ptr()) } == DRIVE_FIXED;
        if fixed || (drives == 0 && letter >= b'C' && PathBuf::from(&root).exists()) {
            for parent in ["", "Games", "Program Files (x86)"] {
                paths.push(
                    PathBuf::from(&root)
                        .join(parent)
                        .join(super::WOW)
                        .to_string_lossy()
                        .into_owned(),
                );
            }
        }
    }
    paths
}
