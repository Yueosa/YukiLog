//! 宿主机、进程与磁盘存储采集器（纯 `/proc` 与只读 `df`，零提权、零 DB/HTTP 依赖）。
//! 兼容 systemd 强化沙箱（`User=yukilog`、`ProtectSystem=strict`），遇 `hidepid` 时优雅降级。

use std::{
    fs,
    path::{Path, PathBuf},
    process::Command,
};

use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
pub struct HostMetrics {
    pub hostname: String,
    pub kernel: String,
    pub cpu_cores: usize,
    pub load_1m: f64,
    pub load_5m: f64,
    pub load_15m: f64,
    pub uptime_secs: u64,
    pub mem_total_bytes: u64,
    pub mem_available_bytes: u64,
    pub mem_used_bytes: u64,
    pub mem_used_percent: f64,
    pub swap_total_bytes: u64,
    pub swap_used_bytes: u64,
}

#[derive(Clone, Debug, Serialize)]
pub struct AppProcessMetrics {
    pub pid: u32,
    pub uptime_secs: u64,
    pub rss_bytes: u64,
    pub peak_rss_bytes: u64,
    pub threads: u32,
    pub open_fds: usize,
    pub version: &'static str,
}

#[derive(Clone, Debug, Serialize)]
pub struct ServiceProcessInfo {
    pub key: &'static str,
    pub label: &'static str,
    pub running: bool,
    pub process_count: usize,
    pub total_rss_bytes: u64,
    pub pids: Vec<u32>,
    pub visibility_limited: bool,
}

#[derive(Clone, Debug, Serialize)]
pub struct DiskUsage {
    pub mount_point: String,
    pub filesystem: String,
    pub total_bytes: u64,
    pub used_bytes: u64,
    pub available_bytes: u64,
    pub used_percent: f64,
}

#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct DirUsage {
    pub file_count: u64,
    pub total_bytes: u64,
}

#[derive(Clone, Debug)]
pub struct SystemSnapshotRaw {
    pub host: HostMetrics,
    pub app: AppProcessMetrics,
    pub processes: Vec<ServiceProcessInfo>,
    pub media_disk: Option<DiskUsage>,
    pub root_disk: Option<DiskUsage>,
    pub media_library_dir: DirUsage,
    pub comment_media_dir: DirUsage,
    pub staging_dir: DirUsage,
}

pub async fn collect_system_metrics(
    public_dir: PathBuf,
    staging_dir: PathBuf,
    app_uptime_secs: u64,
) -> SystemSnapshotRaw {
    tokio::task::spawn_blocking(move || {
        let host = read_host_metrics();
        let app = read_app_process_metrics(app_uptime_secs);
        let processes = scan_related_processes(app.pid, app.rss_bytes);
        let media_disk = read_disk_usage(&public_dir);
        let root_disk = read_disk_usage(Path::new("/")).filter(|root| {
            media_disk
                .as_ref()
                .is_none_or(|media| media.mount_point != root.mount_point)
        });
        let comment_dir_path = public_dir.join("comments");
        let comment_media_dir = scan_dir_usage(&comment_dir_path, None);
        let media_library_dir = scan_dir_usage(&public_dir, Some(&comment_dir_path));
        let staging_usage = scan_dir_usage(&staging_dir, None);

        SystemSnapshotRaw {
            host,
            app,
            processes,
            media_disk,
            root_disk,
            media_library_dir,
            comment_media_dir,
            staging_dir: staging_usage,
        }
    })
    .await
    .unwrap_or_else(|_| SystemSnapshotRaw {
        host: HostMetrics {
            hostname: "unknown".to_owned(),
            kernel: String::new(),
            cpu_cores: 1,
            load_1m: 0.0,
            load_5m: 0.0,
            load_15m: 0.0,
            uptime_secs: 0,
            mem_total_bytes: 0,
            mem_available_bytes: 0,
            mem_used_bytes: 0,
            mem_used_percent: 0.0,
            swap_total_bytes: 0,
            swap_used_bytes: 0,
        },
        app: AppProcessMetrics {
            pid: std::process::id(),
            uptime_secs: app_uptime_secs,
            rss_bytes: 0,
            peak_rss_bytes: 0,
            threads: 1,
            open_fds: 0,
            version: env!("CARGO_PKG_VERSION"),
        },
        processes: Vec::new(),
        media_disk: None,
        root_disk: None,
        media_library_dir: DirUsage::default(),
        comment_media_dir: DirUsage::default(),
        staging_dir: DirUsage::default(),
    })
}

fn read_host_metrics() -> HostMetrics {
    let hostname = fs::read_to_string("/proc/sys/kernel/hostname")
        .ok()
        .map(|s| s.trim().to_owned())
        .filter(|s| !s.is_empty())
        .or_else(|| std::env::var("HOSTNAME").ok())
        .unwrap_or_else(|| "localhost".to_owned());

    let kernel = fs::read_to_string("/proc/sys/kernel/osrelease")
        .map(|s| s.trim().to_owned())
        .unwrap_or_default();

    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(1);

    let (load_1m, load_5m, load_15m) = fs::read_to_string("/proc/loadavg")
        .ok()
        .map(|raw| parse_loadavg(&raw))
        .unwrap_or((0.0, 0.0, 0.0));

    let uptime_secs = fs::read_to_string("/proc/uptime")
        .ok()
        .and_then(|raw| raw.split_whitespace().next()?.parse::<f64>().ok())
        .map(|v| v.max(0.0) as u64)
        .unwrap_or(0);

    let mem = fs::read_to_string("/proc/meminfo")
        .ok()
        .map(|raw| parse_meminfo(&raw))
        .unwrap_or_default();

    let mem_used_bytes = mem.total.saturating_sub(mem.available);
    let mem_used_percent = if mem.total > 0 {
        ((mem_used_bytes as f64 / mem.total as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };

    HostMetrics {
        hostname,
        kernel,
        cpu_cores,
        load_1m,
        load_5m,
        load_15m,
        uptime_secs,
        mem_total_bytes: mem.total,
        mem_available_bytes: mem.available,
        mem_used_bytes,
        mem_used_percent,
        swap_total_bytes: mem.swap_total,
        swap_used_bytes: mem.swap_total.saturating_sub(mem.swap_free),
    }
}

#[derive(Default)]
struct MemInfoParsed {
    total: u64,
    available: u64,
    swap_total: u64,
    swap_free: u64,
}

fn parse_loadavg(raw: &str) -> (f64, f64, f64) {
    let mut parts = raw.split_whitespace();
    let l1 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0.0);
    let l5 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0.0);
    let l15 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0.0);
    (l1, l5, l15)
}

fn parse_meminfo(raw: &str) -> MemInfoParsed {
    let mut out = MemInfoParsed::default();
    let mut mem_free = 0_u64;
    let mut buffers = 0_u64;
    let mut cached = 0_u64;
    let mut has_available = false;

    for line in raw.lines() {
        let Some((key, rest)) = line.split_once(':') else {
            continue;
        };
        let kb = rest
            .split_whitespace()
            .next()
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(0);
        let bytes = kb.saturating_mul(1024);
        match key {
            "MemTotal" => out.total = bytes,
            "MemAvailable" => {
                out.available = bytes;
                has_available = true;
            }
            "MemFree" => mem_free = bytes,
            "Buffers" => buffers = bytes,
            "Cached" => cached = bytes,
            "SwapTotal" => out.swap_total = bytes,
            "SwapFree" => out.swap_free = bytes,
            _ => {}
        }
    }
    if !has_available {
        out.available = mem_free.saturating_add(buffers).saturating_add(cached);
    }
    out
}

fn read_proc_status_kb(status_text: &str, key: &str) -> u64 {
    for line in status_text.lines() {
        if let Some(rest) = line.strip_prefix(key) {
            if let Some(val) = rest.split_whitespace().next().and_then(|v| v.parse::<u64>().ok()) {
                return val.saturating_mul(1024);
            }
        }
    }
    0
}

fn read_proc_threads(status_text: &str) -> u32 {
    for line in status_text.lines() {
        if let Some(rest) = line.strip_prefix("Threads:") {
            if let Some(val) = rest.split_whitespace().next().and_then(|v| v.parse::<u32>().ok()) {
                return val;
            }
        }
    }
    1
}

fn read_app_process_metrics(uptime_secs: u64) -> AppProcessMetrics {
    let status = fs::read_to_string("/proc/self/status").unwrap_or_default();
    let open_fds = fs::read_dir("/proc/self/fd")
        .map(|entries| entries.count())
        .unwrap_or(0);
    AppProcessMetrics {
        pid: std::process::id(),
        uptime_secs,
        rss_bytes: read_proc_status_kb(&status, "VmRSS:"),
        peak_rss_bytes: read_proc_status_kb(&status, "VmHWM:"),
        threads: read_proc_threads(&status),
        open_fds,
        version: env!("CARGO_PKG_VERSION"),
    }
}

fn scan_related_processes(self_pid: u32, self_rss: u64) -> Vec<ServiceProcessInfo> {
    struct Bucket {
        key: &'static str,
        label: &'static str,
        pids: Vec<u32>,
        total_rss: u64,
    }
    let mut buckets = [
        Bucket {
            key: "yukilog-server",
            label: "Web 主服务 (yukilog-server)",
            pids: Vec::new(),
            total_rss: 0,
        },
        Bucket {
            key: "yukilog-mailer",
            label: "邮件投递服务 (yukilog-mailer)",
            pids: Vec::new(),
            total_rss: 0,
        },
        Bucket {
            key: "postgres",
            label: "PostgreSQL 数据库",
            pids: Vec::new(),
            total_rss: 0,
        },
        Bucket {
            key: "nginx",
            label: "Nginx 反向代理",
            pids: Vec::new(),
            total_rss: 0,
        },
    ];

    let mut total_visible = 0_usize;
    if let Ok(entries) = fs::read_dir("/proc") {
        for entry in entries.flatten() {
            let file_name = entry.file_name();
            let Some(name_str) = file_name.to_str() else {
                continue;
            };
            let Ok(pid) = name_str.parse::<u32>() else {
                continue;
            };
            let proc_path = entry.path();
            let Ok(comm_raw) = fs::read_to_string(proc_path.join("comm")) else {
                continue;
            };
            total_visible += 1;
            let comm = comm_raw.trim();
            let target_idx = if pid == self_pid || comm.starts_with("yukilog-server") {
                Some(0)
            } else if comm.starts_with("yukilog-mailer") {
                Some(1)
            } else if comm == "postgres" || comm == "postmaster" {
                Some(2)
            } else if comm == "nginx" {
                Some(3)
            } else {
                None
            };
            if let Some(idx) = target_idx {
                let rss = if pid == self_pid {
                    self_rss
                } else {
                    fs::read_to_string(proc_path.join("status"))
                        .map(|s| read_proc_status_kb(&s, "VmRSS:"))
                        .unwrap_or(0)
                };
                buckets[idx].pids.push(pid);
                buckets[idx].total_rss = buckets[idx].total_rss.saturating_add(rss);
            }
        }
    }

    // 若 /proc 挂载了 hidepid=2，当前非 root 进程可能仅看到自己（以及极少数同 uid 进程）
    let visibility_limited = total_visible <= 3;

    if buckets[0].pids.is_empty() {
        buckets[0].pids.push(self_pid);
        buckets[0].total_rss = self_rss;
    }

    buckets
        .into_iter()
        .map(|mut b| {
            b.pids.sort_unstable();
            let running = !b.pids.is_empty();
            let limited = !running && visibility_limited && b.key != "yukilog-server";
            ServiceProcessInfo {
                key: b.key,
                label: b.label,
                running,
                process_count: b.pids.len(),
                total_rss_bytes: b.total_rss,
                pids: b.pids.into_iter().take(8).collect(),
                visibility_limited: limited,
            }
        })
        .collect()
}

fn read_disk_usage(path: &Path) -> Option<DiskUsage> {
    let output = Command::new("df")
        .args(["-P", "-B1"])
        .arg(path)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout);
    parse_df_posix(&stdout)
}

fn parse_df_posix(stdout: &str) -> Option<DiskUsage> {
    let line = stdout.lines().nth(1)?;
    let parts: Vec<&str> = line.split_whitespace().collect();
    if parts.len() < 6 {
        return None;
    }
    let filesystem = parts[0].to_owned();
    let total_bytes = parts[1].parse::<u64>().ok()?;
    let used_bytes = parts[2].parse::<u64>().ok()?;
    let available_bytes = parts[3].parse::<u64>().ok()?;
    let mount_point = parts[5..].join(" ");
    let used_percent = if total_bytes > 0 {
        ((used_bytes as f64 / total_bytes as f64) * 1000.0).round() / 10.0
    } else {
        0.0
    };
    Some(DiskUsage {
        mount_point,
        filesystem,
        total_bytes,
        used_bytes,
        available_bytes,
        used_percent,
    })
}

fn scan_dir_usage(root: &Path, exclude: Option<&Path>) -> DirUsage {
    if !root.exists() {
        return DirUsage::default();
    }
    let mut stack = vec![root.to_path_buf()];
    let mut usage = DirUsage::default();
    while let Some(dir) = stack.pop() {
        if exclude.is_some_and(|ex| dir == ex) {
            continue;
        }
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for entry in entries.flatten() {
            let path = entry.path();
            if exclude.is_some_and(|ex| path == ex) {
                continue;
            }
            let Ok(meta) = entry.metadata() else {
                continue;
            };
            if meta.is_dir() {
                stack.push(path);
            } else if meta.is_file() {
                usage.file_count = usage.file_count.saturating_add(1);
                usage.total_bytes = usage.total_bytes.saturating_add(meta.len());
            }
        }
    }
    usage
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_meminfo_loadavg_and_df_posix() {
        let mem = parse_meminfo(
            "MemTotal:        4096000 kB\nMemFree:          512000 kB\nMemAvailable:    2048000 kB\nSwapTotal:       1024000 kB\nSwapFree:         768000 kB\n",
        );
        assert_eq!(mem.total, 4096000 * 1024);
        assert_eq!(mem.available, 2048000 * 1024);
        assert_eq!(mem.swap_total - mem.swap_free, 256000 * 1024);

        let load = parse_loadavg("0.42 0.31 0.25 1/128 9999\n");
        assert!((load.0 - 0.42).abs() < 1e-6);
        assert!((load.2 - 0.25).abs() < 1e-6);

        let df = parse_df_posix(
            "Filesystem     1-blocks        Used   Available Capacity Mounted on\n/dev/vda1      42949672960 10737418240 30064771072      26% /\n",
        )
        .expect("df parse");
        assert_eq!(df.mount_point, "/");
        assert_eq!(df.total_bytes, 42949672960);
        assert!((df.used_percent - 25.0).abs() < 0.1);
    }

    #[test]
    fn scans_dir_usage_with_exclusion() {
        let root = std::env::temp_dir().join(format!("yukilog-sys-dir-{}", std::process::id()));
        let sub_a = root.join("aa");
        let sub_cm = root.join("comments");
        fs::create_dir_all(&sub_a).unwrap();
        fs::create_dir_all(&sub_cm).unwrap();
        fs::write(sub_a.join("1.bin"), vec![0_u8; 120]).unwrap();
        fs::write(sub_cm.join("2.bin"), vec![0_u8; 340]).unwrap();

        let lib = scan_dir_usage(&root, Some(&sub_cm));
        let cm = scan_dir_usage(&sub_cm, None);
        assert_eq!(lib.file_count, 1);
        assert_eq!(lib.total_bytes, 120);
        assert_eq!(cm.file_count, 1);
        assert_eq!(cm.total_bytes, 340);

        let _ = fs::remove_dir_all(&root);
    }
}
