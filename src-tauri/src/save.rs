//! Guardar un archivo por partes: un respaldo con fotos no cabe entero en un mensaje del webview. En escritorio se
//! escribe en un temporal de la misma carpeta y se renombra al final; en Android, en el `content://` que dio el sistema.

use crate::db::DbError;
use std::fs::File;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Lo que se está guardando ahora. Uno solo: el diálogo es modal, y empezar otro abandona el anterior.
#[derive(Default)]
pub struct SaveState(pub Mutex<Option<Saving>>);

pub struct Saving {
    file: Option<File>,
    /// Temporal y destino. `None`: se escribe directamente (Android).
    rename: Option<(PathBuf, PathBuf)>,
}

impl Saving {
    /// No toca lo que hubiera en `path` hasta `finish`.
    #[cfg(any(desktop, test))]
    pub fn atomic(path: &Path) -> Result<Self, DbError> {
        let mut name = path.file_name().ok_or_else(|| DbError::msg("ruta sin nombre de archivo"))?.to_os_string();
        name.push(format!(".{}.tmp", std::process::id()));
        let tmp = path.with_file_name(name);
        Ok(Self { file: Some(File::create(&tmp)?), rename: Some((tmp, path.to_path_buf())) })
    }

    #[cfg(mobile)]
    pub fn direct(file: File) -> Self {
        Self { file: Some(file), rename: None }
    }

    pub fn write(&mut self, data: &[u8]) -> Result<(), DbError> {
        self.file.as_mut().ok_or_else(|| DbError::msg("el archivo ya se cerró"))?.write_all(data)?;
        Ok(())
    }

    pub fn finish(mut self) -> Result<(), DbError> {
        let mut file = self.file.take().ok_or_else(|| DbError::msg("el archivo ya se cerró"))?;
        file.flush()?;
        // Hay `content://` que no admiten fsync; en un archivo propio sí tiene que funcionar.
        let synced = file.sync_all();
        drop(file);
        if let Some((tmp, path)) = &self.rename {
            synced?;
            std::fs::rename(tmp, path)?;
            self.rename = None;
        }
        Ok(())
    }
}

/// Sin `finish`, el temporal se borra y lo que hubiera en el destino queda como estaba.
impl Drop for Saving {
    fn drop(&mut self) {
        drop(self.file.take());
        if let Some((tmp, _)) = &self.rename {
            let _ = std::fs::remove_file(tmp);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn writes_in_parts_and_keeps_the_old_file_until_the_end() {
        let dir = std::env::temp_dir().join(format!("cuadra-save-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("respaldo.cuadra.zip");

        let mut first = Saving::atomic(&path).unwrap();
        first.write(b"uno ").unwrap();
        first.write(b"y dos").unwrap();
        assert!(!path.exists());
        first.finish().unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"uno y dos");

        let mut abandoned = Saving::atomic(&path).unwrap();
        abandoned.write(b"a medias").unwrap();
        drop(abandoned);
        assert_eq!(std::fs::read(&path).unwrap(), b"uno y dos");

        Saving::atomic(&path).unwrap().finish().unwrap();
        assert_eq!(std::fs::read(&path).unwrap(), b"");
        assert!(Saving::atomic(&dir.join("no-existe").join("x")).is_err());
        assert!(Saving::atomic(Path::new("/")).is_err());
        assert_eq!(std::fs::read_dir(&dir).unwrap().count(), 1, "no quedan temporales");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
