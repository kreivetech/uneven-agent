use std::fs::{self, OpenOptions};
use std::io::Write;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use crate::ui::{truecolor_bold, blank, dim};

#[cfg(windows)]
mod win32 {
    #[repr(C)]
    #[allow(non_snake_case)]
    pub struct MEMORYSTATUSEX {
        pub dwLength: u32,
        pub dwMemoryLoad: u32,
        pub ullTotalPhys: u64,
        pub ullAvailPhys: u64,
        pub ullTotalPageFile: u64,
        pub ullAvailPageFile: u64,
        pub ullTotalVirtual: u64,
        pub ullAvailVirtual: u64,
        pub ullAvailExtendedVirtual: u64,
    }

    #[repr(C)]
    pub struct FILETIME {
        pub dwLowDateTime: u32,
        pub dwHighDateTime: u32,
    }

    unsafe extern "system" {
        pub fn GlobalMemoryStatusEx(lpBuffer: *mut MEMORYSTATUSEX) -> i32;
        pub fn GetSystemTimes(
            lpIdleTime: *mut FILETIME,
            lpKernelTime: *mut FILETIME,
            lpUserTime: *mut FILETIME,
        ) -> i32;
    }

    pub fn filetime_to_u64(ft: &FILETIME) -> u64 {
        ((ft.dwHighDateTime as u64) << 32) | (ft.dwLowDateTime as u64)
    }
}

#[cfg(target_os = "macos")]
mod macos {
    pub const HOST_CPU_LOAD_INFO: i32 = 3;
    pub const HOST_CPU_LOAD_INFO_COUNT: usize = 4;

    #[repr(C)]
    #[derive(Debug, Copy, Clone)]
    pub struct host_cpu_load_info {
        pub cpu_ticks: [u32; 4],
    }

    unsafe extern "C" {
        pub fn mach_host_self() -> u32;
        pub fn host_statistics(
            host_priv: u32,
            flavor: i32,
            info_out: *mut i32,
            info_out_cnt: *mut u32,
        ) -> i32;
        pub fn sysctlbyname(
            name: *const i8,
            oldp: *mut std::ffi::c_void,
            oldlenp: *mut usize,
            newp: *mut std::ffi::c_void,
            newlen: usize,
        ) -> i32;
    }
}

#[cfg(target_os = "linux")]
pub fn get_free_memory_mb() -> u64 {
    if let Ok(content) = fs::read_to_string("/proc/meminfo") {
        for line in content.lines() {
            if line.starts_with("MemAvailable:") {
                let parts: Vec<&str> = line.split_whitespace().collect();
                if parts.len() >= 2
                    && let Ok(kb) = parts[1].parse::<u64>() {
                        return kb / 1024;
                    }
            }
        }
    }
    1024
}

#[cfg(target_os = "linux")]
pub fn get_cpu_stats() -> Option<(u64, u64)> {
    let content = fs::read_to_string("/proc/stat").ok()?;
    let line = content.lines().next()?;
    let parts: Vec<&str> = line.split_whitespace().collect();
    if parts.len() >= 5 {
        let user = parts[1].parse::<u64>().ok()?;
        let nice = parts[2].parse::<u64>().ok()?;
        let system = parts[3].parse::<u64>().ok()?;
        let idle = parts[4].parse::<u64>().ok()?;
        let total = user + nice + system + idle;
        Some((idle, total))
    } else {
        None
    }
}

#[cfg(target_os = "windows")]
pub fn get_free_memory_mb() -> u64 {
    unsafe {
        let mut status = win32::MEMORYSTATUSEX {
            dwLength: std::mem::size_of::<win32::MEMORYSTATUSEX>() as u32,
            dwMemoryLoad: 0,
            ullTotalPhys: 0,
            ullAvailPhys: 0,
            ullTotalPageFile: 0,
            ullAvailPageFile: 0,
            ullTotalVirtual: 0,
            ullAvailVirtual: 0,
            ullAvailExtendedVirtual: 0,
        };
        if win32::GlobalMemoryStatusEx(&mut status) != 0 {
            return status.ullAvailPhys / (1024 * 1024);
        }
    }
    1024
}

#[cfg(target_os = "windows")]
pub fn get_cpu_stats() -> Option<(u64, u64)> {
    unsafe {
        let mut idle_ft = win32::FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let mut kernel_ft = win32::FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };
        let mut user_ft = win32::FILETIME {
            dwLowDateTime: 0,
            dwHighDateTime: 0,
        };

        if win32::GetSystemTimes(&mut idle_ft, &mut kernel_ft, &mut user_ft) != 0 {
            let idle = win32::filetime_to_u64(&idle_ft);
            let kernel = win32::filetime_to_u64(&kernel_ft);
            let user = win32::filetime_to_u64(&user_ft);
            let total = kernel + user;
            return Some((idle, total));
        }
    }
    None
}

#[cfg(target_os = "macos")]
pub fn get_free_memory_mb() -> u64 {
    unsafe {
        let mut page_size: u64 = 0;
        let mut size = std::mem::size_of::<u64>();
        if macos::sysctlbyname(
            b"hw.pagesize\0".as_ptr() as *const i8,
            &mut page_size as *mut u64 as *mut std::ffi::c_void,
            &mut size,
            std::ptr::null_mut(),
            0,
        ) != 0
        {
            page_size = 4096;
        }

        let mut vm_stats = [0i32; 15];
        let mut count = 15u32;
        let host_port = macos::mach_host_self();
        if macos::host_statistics(host_port, 2, vm_stats.as_mut_ptr(), &mut count) == 0 {
            let free_pages = vm_stats[0] as u64;
            let inactive_pages = vm_stats[2] as u64;
            let available_mem = (free_pages + inactive_pages) * page_size;
            return available_mem / (1024 * 1024);
        }
    }
    1024
}

#[cfg(target_os = "macos")]
pub fn get_cpu_stats() -> Option<(u64, u64)> {
    unsafe {
        let host_port = macos::mach_host_self();
        let mut cpu_info = macos::host_cpu_load_info { cpu_ticks: [0; 4] };
        let mut count = macos::HOST_CPU_LOAD_INFO_COUNT as u32;

        if macos::host_statistics(
            host_port,
            macos::HOST_CPU_LOAD_INFO,
            &mut cpu_info as *mut macos::host_cpu_load_info as *mut i32,
            &mut count,
        ) == 0
        {
            let user = cpu_info.cpu_ticks[0] as u64;
            let system = cpu_info.cpu_ticks[1] as u64;
            let idle = cpu_info.cpu_ticks[2] as u64;
            let nice = cpu_info.cpu_ticks[3] as u64;
            let total = user + system + idle + nice;
            return Some((idle, total));
        }
    }
    None
}

pub struct ResourceGuardian {
    stop_signal: Arc<AtomicBool>,
}

impl ResourceGuardian {
    pub fn start(
        provider: String,
        project_root: std::path::PathBuf,
    ) -> Self {
        let stop_signal = Arc::new(AtomicBool::new(false));
        let stop_clone = stop_signal.clone();

        tokio::spawn(async move {
            let log_dir = project_root.join(".uneven/logs");
            let _ = fs::create_dir_all(&log_dir);
            let log_path = log_dir.join("guardian.md");

            let mut cpu_sample = get_cpu_stats();
            let mut cpu_violations = 0;
            let mut last_log_time: Option<std::time::Instant> = None;

            while !stop_clone.load(Ordering::Relaxed) {
                tokio::time::sleep(Duration::from_secs(1)).await;

                let free_mem = get_free_memory_mb();
                let cpu_usage = if let Some((idle1, total1)) = cpu_sample {
                    if let Some((idle2, total2)) = get_cpu_stats() {
                        let idle_diff = idle2.saturating_sub(idle1);
                        let total_diff = total2.saturating_sub(total1);
                        cpu_sample = Some((idle2, total2));
                        if total_diff > 0 {
                            (1.0 - (idle_diff as f64) / (total_diff as f64)) * 100.0
                        } else {
                            0.0
                        }
                    } else {
                        0.0
                    }
                } else {
                    cpu_sample = get_cpu_stats();
                    0.0
                };

                let should_log = last_log_time.is_none()
                    || free_mem < 500
                    || cpu_usage > 80.0
                    || last_log_time.unwrap().elapsed() >= Duration::from_secs(30);

                if should_log {
                    last_log_time = Some(std::time::Instant::now());
                    // Log stats to guardian.md
                    if let Ok(mut file) = OpenOptions::new()
                        .create(true)
                        .append(true)
                        .open(&log_path)
                    {
                        let now = chrono::Utc::now().to_rfc3339();
                        let _ = writeln!(
                            file,
                            "[{}] Provider: {}, CPU Usage: {:.1}%, Free Mem: {}MB",
                            now, provider, cpu_usage, free_mem
                        );
                    }
                }

                // Check RAM
                if free_mem < 200 {
                    let reason = format!("Memory critically low ({}MB free)", free_mem);
                    Self::log_interrupt(&log_path, &provider, &reason);
                    Self::interrupt(&provider, &reason);
                }

                // Check CPU
                if cpu_usage > 87.0 {
                    cpu_violations += 1;
                    if cpu_violations >= 3 {
                        let reason = format!("Sustained CPU usage too high ({:.1}%)", cpu_usage);
                        Self::log_interrupt(&log_path, &provider, &reason);
                        Self::interrupt(&provider, &reason);
                    }
                } else {
                    cpu_violations = 0;
                }
            }
        });

        Self { stop_signal }
    }

    pub fn stop(&self) {
        self.stop_signal.store(true, Ordering::Relaxed);
    }

    fn log_interrupt(log_path: &std::path::Path, provider: &str, reason: &str) {
        if let Ok(mut file) = OpenOptions::new()
            .create(true)
            .append(true)
            .open(log_path)
        {
            let now = chrono::Utc::now().to_rfc3339();
            let _ = writeln!(
                file,
                "[{}] SAFETY INTERRUPT: {} (Provider: {})",
                now, reason, provider
            );
        }
    }

    fn interrupt(provider: &str, reason: &str) -> ! {
        // Interrupt inference
        uneven_core::infrastructure::llm::interrupt_local_inference();

        // Print warning matching TS style
        println!("\n{}", truecolor_bold(&format!("  Safety interrupt: {}", reason), 255, 107, 53));
        blank();
        if provider == "local" {
            println!("{}", dim("  Action stopped to prevent system freeze during local inference."));
        } else {
            println!("{}", dim(&format!("  System is under heavy external load ({} mode).", provider)));
            println!("{}", dim("  Action stopped to keep your machine responsive."));
        }
        blank();
        {
            use std::io::Write;
            let _ = std::io::stdout().flush();
        }
        std::process::exit(0);
    }
}
