//! 宿主机运维空间清理工具（供 `yukilog-admin cleanup-storage` 调用）。
//!
//! - 默认以 **只读预览（dry-run）** 模式运行，仅在显式传入 `--apply` 时才实际删除文件或压缩日志；
//! - 严格按时间戳前缀（`YYYYMMDDTHHMMSSZ`）筛选可裁剪的历史备份与历史发布目录，绝不误删未知目录或进行中的 `.partial`/`.incoming-*` 临时目录；
//! - 始终解析 `/var/www/yukilog/current` 符号链接并**强制保护当前生效版本**（即使已回滚到较早时间戳也绝不删除）。

use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Command,
    time::{Duration, SystemTime},
};

#[cfg(unix)]
use std::os::unix::fs::PermissionsExt;

/// 媒体 staging 孤立临时文件的最小留存时长（避免误删正在进行中的上传）。
const STAGING_STALE_AGE: Duration = Duration::from_secs(24 * 3600);

#[derive(Debug, Clone)]
pub struct StorageCleanupOptions {
    pub backups_dir: PathBuf,
    pub www_dir: PathBuf,
    pub media_staging_dir: Option<PathBuf>,
    pub journal_dir: PathBuf,
    pub keep_backups: usize,
    pub keep_releases: usize,
    pub clean_incoming: bool,
    pub clean_build_cache: bool,
    pub clean_staging: bool,
    pub journal_max_size: Option<String>,
    pub apply: bool,
}

impl Default for StorageCleanupOptions {
    fn default() -> Self {
        let staging_dir = std::env::var_os("YUKILOG_MEDIA_DIR")
            .map(|dir| PathBuf::from(dir).join("staging"))
            .unwrap_or_else(|| PathBuf::from("/var/lib/yukilog/media/staging"));
        Self {
            backups_dir: PathBuf::from("/var/backups/yukilog"),
            www_dir: PathBuf::from("/var/www/yukilog"),
            media_staging_dir: Some(staging_dir),
            journal_dir: PathBuf::from("/var/log/journal"),
            keep_backups: 3,
            keep_releases: 2,
            clean_incoming: true,
            clean_build_cache: false,
            clean_staging: true,
            journal_max_size: Some("200M".to_owned()),
            apply: false,
        }
    }
}

#[derive(Debug, Clone)]
pub struct CleanupEntry {
    pub path: PathBuf,
    pub name: String,
    pub bytes: u64,
}

#[derive(Debug, Clone, Default)]
pub struct CategoryPlan {
    pub root: PathBuf,
    pub exists: bool,
    pub kept: Vec<String>,
    pub targets: Vec<CleanupEntry>,
    pub note: Option<String>,
}

impl CategoryPlan {
    pub fn reclaimable_bytes(&self) -> u64 {
        self.targets.iter().map(|entry| entry.bytes).sum()
    }
}

#[derive(Debug, Clone)]
pub struct JournalPlan {
    pub target_size: Option<String>,
    pub before_bytes: Option<u64>,
    pub after_bytes: Option<u64>,
    pub executed: bool,
    pub warning: Option<String>,
}

#[derive(Debug, Clone)]
pub struct CleanupReport {
    pub apply: bool,
    pub active_release_name: Option<String>,
    pub backups: CategoryPlan,
    pub releases: CategoryPlan,
    pub incoming: CategoryPlan,
    pub media_staging: CategoryPlan,
    pub build_cache: CategoryPlan,
    pub journal: JournalPlan,
    pub deleted_entries: usize,
    pub reclaimed_bytes: u64,
    pub warnings: Vec<String>,
}

/// 判断目录名是否符合 YukiLog 的 UTC 时间戳前缀（`YYYYMMDDTHHMMSSZ`）。
pub fn is_timestamp_entry_name(name: &str) -> bool {
    let bytes = name.as_bytes();
    if bytes.len() < 16 {
        return false;
    }
    bytes[0..8].iter().all(u8::is_ascii_digit)
        && bytes[8] == b'T'
        && bytes[9..15].iter().all(u8::is_ascii_digit)
        && bytes[15] == b'Z'
}

/// 统计文件或目录树的真实磁盘字节占用（绝不跟随符号链接）。
pub fn path_size_no_follow(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    if meta.file_type().is_symlink() {
        return 0;
    }
    if meta.is_file() {
        return meta.len();
    }
    if !meta.is_dir() {
        return 0;
    }
    let mut total = 0_u64;
    let Ok(entries) = fs::read_dir(path) else {
        return 0;
    };
    for entry in entries.flatten() {
        total = total.saturating_add(path_size_no_follow(&entry.path()));
    }
    total
}

/// 递归放开只读目录权限后再删除（适配 `releases/*` 的 `chmod -R a-w` 保护）。
fn remove_path_safely(path: &Path) -> io::Result<()> {
    let meta = fs::symlink_metadata(path)?;
    if meta.file_type().is_symlink() || meta.is_file() {
        return fs::remove_file(path);
    }
    if meta.is_dir() {
        #[cfg(unix)]
        make_tree_writable(path);
        return fs::remove_dir_all(path);
    }
    Ok(())
}

#[cfg(unix)]
fn make_tree_writable(path: &Path) {
    if let Ok(meta) = fs::symlink_metadata(path) {
        if meta.file_type().is_symlink() {
            return;
        }
        if meta.is_dir() {
            let mode = meta.permissions().mode();
            if mode & 0o700 != 0o700 {
                let _ = fs::set_permissions(path, fs::Permissions::from_mode(mode | 0o700));
            }
            if let Ok(entries) = fs::read_dir(path) {
                for entry in entries.flatten() {
                    make_tree_writable(&entry.path());
                }
            }
        }
    }
}

fn plan_timestamped_dirs(
    root: &Path,
    keep: usize,
    protected_canonical: Option<&Path>,
) -> io::Result<CategoryPlan> {
    let mut plan = CategoryPlan {
        root: root.to_path_buf(),
        exists: root.is_dir(),
        ..Default::default()
    };
    if !plan.exists {
        plan.note = Some("目录不存在，已跳过".to_owned());
        return Ok(plan);
    }

    let mut items: Vec<(String, PathBuf, Option<PathBuf>)> = Vec::new();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() || !file_type.is_dir() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !is_timestamp_entry_name(&name) {
            continue;
        }
        let path = entry.path();
        let canonical = fs::canonicalize(&path).ok();
        items.push((name, path, canonical));
    }

    // 按 UTC 时间戳升序排列（最旧在前，最新在后）
    items.sort_by(|a, b| a.0.cmp(&b.0));

    let keep_count = keep.max(1);
    let split_at = items.len().saturating_sub(keep_count);
    for (idx, (name, path, canonical)) in items.into_iter().enumerate() {
        let is_protected = protected_canonical
            .zip(canonical.as_deref())
            .is_some_and(|(active, current)| active == current);
        if idx >= split_at || is_protected {
            let label = if is_protected {
                format!("{name}（当前运行）")
            } else {
                name
            };
            plan.kept.push(label);
        } else {
            let bytes = path_size_no_follow(&path);
            plan.targets.push(CleanupEntry { path, name, bytes });
        }
    }

    Ok(plan)
}

fn plan_incoming(www_dir: &Path, enabled: bool) -> io::Result<CategoryPlan> {
    let root = www_dir.join("incoming");
    let mut plan = CategoryPlan {
        root: root.clone(),
        exists: root.is_dir(),
        ..Default::default()
    };
    if !enabled {
        plan.note = Some("已按参数跳过 incoming 清理".to_owned());
        return Ok(plan);
    }
    if !plan.exists {
        plan.note = Some("目录不存在，已跳过".to_owned());
        return Ok(plan);
    }

    let mut entries = Vec::new();
    for entry in fs::read_dir(&root)? {
        let entry = entry?;
        let file_type = entry.file_type()?;
        if file_type.is_symlink() || !file_type.is_file() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".tar.gz") && !name.ends_with(".tar.gz.sha256") {
            plan.kept.push(name);
            continue;
        }
        let path = entry.path();
        let bytes = path_size_no_follow(&path);
        entries.push(CleanupEntry { path, name, bytes });
    }
    entries.sort_by(|a, b| a.name.cmp(&b.name));
    plan.targets = entries;
    Ok(plan)
}

fn plan_media_staging(staging_dir: Option<&Path>, enabled: bool) -> io::Result<CategoryPlan> {
    let Some(root) = staging_dir else {
        return Ok(CategoryPlan {
            note: Some("未配置媒体 staging 目录，已跳过".to_owned()),
            ..Default::default()
        });
    };
    let mut plan = CategoryPlan {
        root: root.to_path_buf(),
        exists: root.is_dir(),
        ..Default::default()
    };
    if !enabled {
        plan.note = Some("已按参数跳过 staging 清理".to_owned());
        return Ok(plan);
    }
    if !plan.exists {
        plan.note = Some("目录不存在，已跳过".to_owned());
        return Ok(plan);
    }

    let now = SystemTime::now();
    for entry in fs::read_dir(root)? {
        let entry = entry?;
        let path = entry.path();
        let meta = fs::symlink_metadata(&path)?;
        if meta.file_type().is_symlink() {
            continue;
        }
        let name = entry.file_name().to_string_lossy().into_owned();
        let is_stale = meta
            .modified()
            .ok()
            .and_then(|mtime| now.duration_since(mtime).ok())
            .is_some_and(|age| age >= STAGING_STALE_AGE);
        if is_stale {
            let bytes = path_size_no_follow(&path);
            plan.targets.push(CleanupEntry { path, name, bytes });
        } else {
            plan.kept.push(name);
        }
    }
    plan.targets.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(plan)
}

fn plan_build_cache(www_dir: &Path, enabled: bool) -> CategoryPlan {
    let root = www_dir.join("build-cache");
    let mut plan = CategoryPlan {
        root: root.clone(),
        exists: root.is_dir(),
        ..Default::default()
    };
    if !plan.exists {
        plan.note = Some("目录不存在，已跳过".to_owned());
        return plan;
    }
    if !enabled {
        let size = path_size_no_follow(&root);
        plan.note = Some(format!(
            "默认保留以加速增量编译（当前 {}，如需清理可加 --include-build-cache）",
            format_bytes(size)
        ));
        return plan;
    }

    for sub in ["target", "stage", "tmp"] {
        let path = root.join(sub);
        if path.exists() {
            let bytes = path_size_no_follow(&path);
            plan.targets.push(CleanupEntry {
                path,
                name: sub.to_owned(),
                bytes,
            });
        }
    }
    if root.join("cargo-home").exists() {
        plan.kept.push("cargo-home（依赖源码缓存）".to_owned());
    }
    plan
}

/// 生成清理计划并按 `opts.apply` 决定是否实际执行。
pub fn run_storage_cleanup(opts: &StorageCleanupOptions) -> io::Result<CleanupReport> {
    let current_link = opts.www_dir.join("current");
    let active_release = fs::canonicalize(&current_link).ok();
    let active_release_name = active_release
        .as_deref()
        .and_then(|p| p.file_name())
        .map(|n| n.to_string_lossy().into_owned());

    let backups = plan_timestamped_dirs(&opts.backups_dir, opts.keep_backups, None)?;
    let releases = plan_timestamped_dirs(
        &opts.www_dir.join("releases"),
        opts.keep_releases,
        active_release.as_deref(),
    )?;
    let incoming = plan_incoming(&opts.www_dir, opts.clean_incoming)?;
    let media_staging = plan_media_staging(opts.media_staging_dir.as_deref(), opts.clean_staging)?;
    let build_cache = plan_build_cache(&opts.www_dir, opts.clean_build_cache);

    let journal_before = opts
        .journal_dir
        .is_dir()
        .then(|| path_size_no_follow(&opts.journal_dir));
    let mut journal = JournalPlan {
        target_size: opts.journal_max_size.clone(),
        before_bytes: journal_before,
        after_bytes: None,
        executed: false,
        warning: None,
    };

    let mut deleted_entries = 0_usize;
    let mut reclaimed_bytes = 0_u64;
    let mut warnings = Vec::new();

    if opts.apply {
        let all_categories = [&backups, &releases, &incoming, &media_staging, &build_cache];
        for category in all_categories {
            for entry in &category.targets {
                // 二次防线：删除前再次核对绝非当前运行中的 release
                if let (Some(active), Ok(target_canon)) =
                    (active_release.as_deref(), fs::canonicalize(&entry.path))
                    && active == target_canon
                {
                    warnings.push(format!("已阻止删除当前生效版本：{}", entry.path.display()));
                    continue;
                }
                match remove_path_safely(&entry.path) {
                    Ok(()) => {
                        deleted_entries += 1;
                        reclaimed_bytes = reclaimed_bytes.saturating_add(entry.bytes);
                    }
                    Err(err) => {
                        warnings.push(format!("删除 {} 失败：{err}", entry.path.display()));
                    }
                }
            }
        }

        if let Some(ref max_size) = opts.journal_max_size {
            match Command::new("journalctl")
                .arg(format!("--vacuum-size={max_size}"))
                .output()
            {
                Ok(output) if output.status.success() => {
                    journal.executed = true;
                    journal.after_bytes = opts
                        .journal_dir
                        .is_dir()
                        .then(|| path_size_no_follow(&opts.journal_dir));
                    if let (Some(before), Some(after)) = (journal.before_bytes, journal.after_bytes)
                    {
                        reclaimed_bytes = reclaimed_bytes.saturating_add(before.saturating_sub(after));
                    }
                }
                Ok(output) => {
                    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_owned();
                    let msg = if stderr.is_empty() {
                        format!("journalctl 返回非零状态：{}", output.status)
                    } else {
                        format!("journalctl 清理失败：{stderr}")
                    };
                    journal.warning = Some(msg.clone());
                    warnings.push(msg);
                }
                Err(err) => {
                    let msg = format!("未能调用 journalctl（可忽略或手动执行）：{err}");
                    journal.warning = Some(msg.clone());
                    warnings.push(msg);
                }
            }
        }
    } else {
        reclaimed_bytes = backups.reclaimable_bytes()
            + releases.reclaimable_bytes()
            + incoming.reclaimable_bytes()
            + media_staging.reclaimable_bytes()
            + build_cache.reclaimable_bytes();
    }

    Ok(CleanupReport {
        apply: opts.apply,
        active_release_name,
        backups,
        releases,
        incoming,
        media_staging,
        build_cache,
        journal,
        deleted_entries,
        reclaimed_bytes,
        warnings,
    })
}

pub fn format_bytes(bytes: u64) -> String {
    const KIB: f64 = 1024.0;
    const MIB: f64 = KIB * 1024.0;
    const GIB: f64 = MIB * 1024.0;
    let value = bytes as f64;
    if value >= GIB {
        format!("{:.2} GiB", value / GIB)
    } else if value >= MIB {
        format!("{:.1} MiB", value / MIB)
    } else if value >= KIB {
        format!("{:.1} KiB", value / KIB)
    } else {
        format!("{bytes} B")
    }
}

pub fn format_cleanup_report(report: &CleanupReport) -> String {
    let mut out = String::new();
    if report.apply {
        out.push_str("=== YukiLog 运维空间清理结果 ===\n");
    } else {
        out.push_str("=== YukiLog 运维空间清理预览（dry-run，不会删除任何文件）===\n");
    }
    if let Some(ref active) = report.active_release_name {
        out.push_str(&format!("当前运行版本（强制保护）：{active}\n"));
    }

    let sections: [(&str, &CategoryPlan); 5] = [
        ("历史备份", &report.backups),
        ("历史发布", &report.releases),
        ("临时发布包", &report.incoming),
        ("超时上传暂存", &report.media_staging),
        ("编译缓存", &report.build_cache),
    ];
    for (title, cat) in sections {
        out.push_str(&format!("\n[{title}] {}\n", cat.root.display()));
        if let Some(ref note) = cat.note {
            out.push_str(&format!("  说明：{note}\n"));
            continue;
        }
        if !cat.kept.is_empty() {
            out.push_str(&format!(
                "  保留（{} 项）：{}\n",
                cat.kept.len(),
                cat.kept.join(", ")
            ));
        }
        if cat.targets.is_empty() {
            out.push_str("  可清理：无\n");
        } else {
            let verb = if report.apply { "已清理" } else { "待清理" };
            out.push_str(&format!(
                "  {verb}（{} 项，共 {}）：\n",
                cat.targets.len(),
                format_bytes(cat.reclaimable_bytes())
            ));
            for item in &cat.targets {
                out.push_str(&format!("    - {} ({})\n", item.name, format_bytes(item.bytes)));
            }
        }
    }

    out.push_str("\n[系统日志 journalctl]\n");
    match &report.journal.target_size {
        None => out.push_str("  说明：已按参数跳过\n"),
        Some(limit) => {
            if let Some(before) = report.journal.before_bytes {
                out.push_str(&format!("  当前占用：{}\n", format_bytes(before)));
            }
            if report.apply {
                if report.journal.executed {
                    let after_text = report
                        .journal
                        .after_bytes
                        .map(format_bytes)
                        .unwrap_or_else(|| "未知".to_owned());
                    out.push_str(&format!("  已执行 vacuum（上限 {limit}），清理后：{after_text}\n"));
                } else if let Some(ref warn) = report.journal.warning {
                    out.push_str(&format!("  警告：{warn}\n"));
                }
            } else {
                out.push_str(&format!("  执行后将运行：journalctl --vacuum-size={limit}\n"));
            }
        }
    }

    if !report.warnings.is_empty() {
        out.push_str("\n[提示 / 警告]\n");
        for warn in &report.warnings {
            out.push_str(&format!("  ! {warn}\n"));
        }
    }

    out.push('\n');
    if report.apply {
        out.push_str(&format!(
            "清理完成：共移除 {} 项，释放空间约 {}。\n",
            report.deleted_entries,
            format_bytes(report.reclaimed_bytes)
        ));
    } else {
        out.push_str(&format!(
            "预计可释放文件空间：{}（不含 journalctl 日志瘦身）。\n确认无误后请加 --apply 执行实际清理。\n",
            format_bytes(report.reclaimed_bytes)
        ));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::symlink;

    fn make_temp_root(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .unwrap()
            .as_nanos();
        let dir = std::env::temp_dir().join(format!(
            "yukilog-storage-cleanup-{label}-{}-{nanos}",
            std::process::id()
        ));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn write_sized(path: &Path, bytes: usize) {
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).unwrap();
        }
        fs::write(path, vec![b'x'; bytes]).unwrap();
    }

    #[test]
    fn dry_run_reports_reclaimable_without_deleting_anything() {
        let root = make_temp_root("dryrun");
        let backups = root.join("backups");
        let www = root.join("www");
        write_sized(&backups.join("20261201T000000Z-1/database.dump"), 1024);
        write_sized(&backups.join("20261202T000000Z-2/database.dump"), 2048);
        write_sized(&backups.join("20261203T000000Z-3/database.dump"), 4096);
        write_sized(&www.join("incoming/yukilog-20261201T000000Z-aaaaaaa.tar.gz"), 512);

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
        assert!(www.join("incoming/yukilog-20261201T000000Z-aaaaaaa.tar.gz").exists());

        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn apply_prunes_old_backups_readonly_releases_and_protects_rolled_back_current() {
        let root = make_temp_root("apply");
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
        write_sized(&www.join("incoming/yukilog-20261204T000000Z-4444444.tar.gz"), 300);
        write_sized(&www.join("incoming/yukilog-20261204T000000Z-4444444.tar.gz.sha256"), 64);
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
        assert_eq!(report.active_release_name.as_deref(), Some("20261201T000000Z-1111111"));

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
        assert!(!www.join("incoming/yukilog-20261204T000000Z-4444444.tar.gz").exists());
        assert!(www.join("build-cache/target/release/bin").exists());

        // 释放临时目录（先放开只读权限）
        make_tree_writable(&root);
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn cleans_build_cache_only_when_explicitly_opted_in() {
        let root = make_temp_root("buildcache");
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

        fs::remove_dir_all(&root).unwrap();
    }
}
