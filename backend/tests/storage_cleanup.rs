mod common;

use std::{fs, path::Path};

#[cfg(unix)]
use std::os::unix::fs::{PermissionsExt, symlink};

use yukilog_server::ops::storage_cleanup::{StorageCleanupOptions, run_storage_cleanup};

use common::TempDir;

fn write_sized(path: &Path, bytes: usize) {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(path, vec![b'x'; bytes]).unwrap();
}

#[test]
fn dry_run_reports_reclaimable_without_deleting_anything() {
    let root = TempDir::new("storage-dryrun").unwrap();
    let backups = root.join("backups");
    let www = root.join("www");
    write_sized(&backups.join("20261201T000000Z-1/database.dump"), 1024);
    write_sized(&backups.join("20261202T000000Z-2/database.dump"), 2048);
    write_sized(&backups.join("20261203T000000Z-3/database.dump"), 4096);
    write_sized(
        &www.join("incoming/yukilog-20261201T000000Z-aaaaaaa.tar.gz"),
        512,
    );

    let opts = StorageCleanupOptions {
        backups_dir: backups.clone(),
        www_dir: www.clone(),
        media_staging_dir: None,
        journal_dir: root.join("no-journal"),
        keep_backups: 2,
        keep_releases: 2,
        clean_incoming: true,
        clean_build_cache: false,
        clean_staging: false,
        journal_max_size: None,
        apply: false,
    };

    let report = run_storage_cleanup(&opts).unwrap();
    assert!(!report.apply);
    assert_eq!(report.backups.targets.len(), 1);
    assert_eq!(report.backups.targets[0].name, "20261201T000000Z-1");
    assert_eq!(report.incoming.targets.len(), 1);
    assert_eq!(report.reclaimed_bytes, 1024 + 512);
    // 确认未实际删除
    assert!(backups.join("20261201T000000Z-1").exists());
    assert!(
        www.join("incoming/yukilog-20261201T000000Z-aaaaaaa.tar.gz")
            .exists()
    );
}

#[cfg(unix)]
#[test]
fn apply_prunes_old_backups_readonly_releases_and_protects_rolled_back_current() {
    let root = TempDir::new("storage-apply").unwrap();
    let backups = root.join("backups");
    let www = root.join("www");
    let releases = www.join("releases");

    // 4 个备份 + 1 个进行中的 .partial（绝不能碰）+ 1 个非时间戳目录（绝不能碰）
    write_sized(&backups.join("20261201T000000Z-1/media.tar.gz"), 1000);
    write_sized(&backups.join("20261202T000000Z-2/media.tar.gz"), 1000);
    write_sized(&backups.join("20261203T000000Z-3/media.tar.gz"), 1000);
    write_sized(&backups.join("20261204T000000Z-4/media.tar.gz"), 1000);
    write_sized(&backups.join(".20261205T000000Z-5.partial/media.tar.gz"), 500);
    write_sized(&backups.join("manual-keep/note.txt"), 100);

    // 4 个发布目录（全部模拟 chmod a-w 只读），其中 current 故意指向最旧的回滚版本！
    let r1 = releases.join("20261201T000000Z-1111111");
    let r2 = releases.join("20261202T000000Z-2222222");
    let r3 = releases.join("20261203T000000Z-3333333");
    let r4 = releases.join("20261204T000000Z-4444444");
    for dir in [&r1, &r2, &r3, &r4] {
        write_sized(&dir.join("bin/yukilog-server"), 2048);
        fs::set_permissions(dir.join("bin"), fs::Permissions::from_mode(0o555)).unwrap();
        fs::set_permissions(dir, fs::Permissions::from_mode(0o555)).unwrap();
    }
    symlink(&r1, www.join("current")).unwrap();

    // incoming + build-cache
    write_sized(
        &www.join("incoming/yukilog-20261204T000000Z-4444444.tar.gz"),
        300,
    );
    write_sized(
        &www.join("incoming/yukilog-20261204T000000Z-4444444.tar.gz.sha256"),
        64,
    );
    write_sized(&www.join("build-cache/target/release/bin"), 4096);

    let opts = StorageCleanupOptions {
        backups_dir: backups.clone(),
        www_dir: www.clone(),
        media_staging_dir: None,
        journal_dir: root.join("no-journal"),
        keep_backups: 2,
        keep_releases: 2,
        clean_incoming: true,
        clean_build_cache: false,
        clean_staging: false,
        journal_max_size: None,
        apply: true,
    };

    let report = run_storage_cleanup(&opts).unwrap();
    assert!(report.warnings.is_empty(), "warnings: {:?}", report.warnings);
    assert_eq!(
        report.active_release_name.as_deref(),
        Some("20261201T000000Z-1111111")
    );

    // 备份：1、2 删除，3、4 与 .partial、manual-keep 保留
    assert!(!backups.join("20261201T000000Z-1").exists());
    assert!(!backups.join("20261202T000000Z-2").exists());
    assert!(backups.join("20261203T000000Z-3").exists());
    assert!(backups.join("20261204T000000Z-4").exists());
    assert!(backups.join(".20261205T000000Z-5.partial").exists());
    assert!(backups.join("manual-keep").exists());

    // 发布目录：r1（current 保护）、r3、r4（最新 2 份）保留；只读 r2 被成功清理！
    assert!(r1.exists());
    assert!(!r2.exists());
    assert!(r3.exists());
    assert!(r4.exists());

    // incoming 清空；build-cache 默认保留
    assert!(
        !www.join("incoming/yukilog-20261204T000000Z-4444444.tar.gz")
            .exists()
    );
    assert!(www.join("build-cache/target/release/bin").exists());
}

#[test]
fn cleans_build_cache_only_when_explicitly_opted_in() {
    let root = TempDir::new("storage-buildcache").unwrap();
    let www = root.join("www");
    write_sized(&www.join("build-cache/target/debug.o"), 4096);
    write_sized(&www.join("build-cache/stage/RELEASE"), 32);
    write_sized(&www.join("build-cache/cargo-home/config"), 64);

    let opts = StorageCleanupOptions {
        backups_dir: root.join("no-backups"),
        www_dir: www.clone(),
        media_staging_dir: None,
        journal_dir: root.join("no-journal"),
        keep_backups: 2,
        keep_releases: 2,
        clean_incoming: false,
        clean_build_cache: true,
        clean_staging: false,
        journal_max_size: None,
        apply: true,
    };

    let report = run_storage_cleanup(&opts).unwrap();
    assert!(!www.join("build-cache/target").exists());
    assert!(!www.join("build-cache/stage").exists());
    assert!(www.join("build-cache/cargo-home/config").exists());
    assert_eq!(report.reclaimed_bytes, 4096 + 32);
}
