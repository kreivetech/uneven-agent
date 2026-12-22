use crate::state::AppState;
use dioxus::prelude::*;
use uneven_core::application::{LicenseService, TokenQuotaService};

#[component]
pub fn QuotaPlanSection() -> Element {
    let mut state = use_context::<Signal<AppState>>();
    let quota = TokenQuotaService::get_quota_metrics();
    let active_tier = state.read().license_tier.clone();

    let mut license_key_input = crate::utils::BufferedInput::use_buffered_input();
    let mut license_busy = use_signal(|| false);
    let mut license_feedback = use_signal(|| None::<String>);

    rsx! {
        div { class: "flex flex-col gap-5",
            // Token Usage & Plan Quotas Dashboard
            div { class: "bg-[#111111] border border-[#202020] rounded-xl p-5 flex flex-col gap-4 shadow-xl",
                div { class: "flex items-center justify-between border-b border-[#1c1c1c] pb-3 flex-wrap gap-2",
                    div {
                        h2 { class: "text-sm font-semibold text-neutral-100 flex items-center gap-2",
                            "Token Quota & Consumption"
                        }
                        p { class: "text-xs text-neutral-500 mt-0.5",
                            "Real-time sliding window quota tracking and compaction optimization"
                        }
                    }
                }

                div { class: "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 pt-1",
                    // Card 1: 5-Hour Work Turn
                    div { class: "p-3.5 bg-[#141414] border border-[#242424] rounded-xl flex flex-col justify-between gap-3",
                        div { class: "flex items-center justify-between text-xs",
                            span { class: "text-neutral-400 font-medium", "Work Turn (5h)" }
                            span {
                                class: if quota.turn_5h_percent >= 90.0 {
                                    "text-rose-400 font-mono font-bold"
                                } else if quota.turn_5h_percent >= 70.0 {
                                    "text-amber-400 font-mono font-bold"
                                } else {
                                    "text-cyan-400 font-mono font-bold"
                                },
                                "{quota.turn_5h_percent:.1}%"
                            }
                        }
                        div { class: "w-full h-2 rounded-full bg-[#202020] overflow-hidden",
                            div {
                                class: if quota.turn_5h_percent >= 90.0 {
                                    "h-full rounded-full bg-rose-500 transition-all duration-500"
                                } else if quota.turn_5h_percent >= 70.0 {
                                    "h-full rounded-full bg-amber-500 transition-all duration-500"
                                } else {
                                    "h-full rounded-full bg-cyan-400 transition-all duration-500"
                                },
                                style: "width: {quota.turn_5h_percent.clamp(0.0, 100.0)}%;",
                            }
                        }
                        div { class: "flex items-center justify-between text-[10px] text-neutral-500 font-mono",
                            span { "Sliding window" }
                            span { "Resets in {quota.turn_remaining_minutes}m" }
                        }
                    }

                    // Card 2: Weekly Window
                    div { class: "p-3.5 bg-[#141414] border border-[#242424] rounded-xl flex flex-col justify-between gap-3",
                        div { class: "flex items-center justify-between text-xs",
                            span { class: "text-neutral-400 font-medium", "Weekly Window" }
                            span {
                                class: if quota.weekly_percent >= 90.0 {
                                    "text-rose-400 font-mono font-bold"
                                } else {
                                    "text-emerald-400 font-mono font-bold"
                                },
                                "{quota.weekly_percent:.1}%"
                            }
                        }
                        div { class: "w-full h-2 rounded-full bg-[#202020] overflow-hidden",
                            div {
                                class: "h-full rounded-full bg-emerald-400 transition-all duration-500",
                                style: "width: {quota.weekly_percent.clamp(0.0, 100.0)}%;",
                            }
                        }
                        div { class: "flex items-center justify-between text-[10px] text-neutral-500 font-mono",
                            span { "Rolling 7 days" }
                            span {
                                if quota.weekly_percent >= 90.0 { "High activity" } else { "Healthy" }
                            }
                        }
                    }

                    // Card 3: Monthly Quota
                    div { class: "p-3.5 bg-[#141414] border border-[#242424] rounded-xl flex flex-col justify-between gap-3",
                        div { class: "flex items-center justify-between text-xs",
                            span { class: "text-neutral-400 font-medium", "Monthly Quota" }
                            span {
                                class: if quota.monthly_percent >= 90.0 {
                                    "text-rose-400 font-mono font-bold"
                                } else {
                                    "text-cyan-300 font-mono font-bold"
                                },
                                "{quota.monthly_percent:.1}%"
                            }
                        }
                        div { class: "w-full h-2 rounded-full bg-[#202020] overflow-hidden",
                            div {
                                class: "h-full rounded-full bg-cyan-400 transition-all duration-500",
                                style: "width: {quota.monthly_percent.clamp(0.0, 100.0)}%;",
                            }
                        }
                        div { class: "flex items-center justify-between text-[10px] text-neutral-500 font-mono",
                            span { "Billing cycle" }
                            span { "{quota.month_days_remaining}d remaining" }
                        }
                    }

                    // Card 4: Efficiency Boost
                    div { class: "p-3.5 bg-[#141414] border border-[#242424] rounded-xl flex flex-col justify-between gap-3",
                        div { class: "flex items-center justify-between text-xs",
                            span { class: "text-neutral-400 font-medium", "Efficiency Boost" }
                            span { class: "text-cyan-400 font-mono font-bold", "+{quota.optimization_savings_percent:.1}%" }
                        }
                        div { class: "w-full h-2 rounded-full bg-[#202020] overflow-hidden",
                            div {
                                class: "h-full rounded-full bg-cyan-500 transition-all duration-500",
                                style: "width: {quota.optimization_savings_percent.clamp(0.0, 100.0)}%;",
                            }
                        }
                        div { class: "flex items-center justify-between text-[10px] text-neutral-500 font-mono",
                            span { "Context Compaction" }
                            span { "Tokens saved" }
                        }
                    }
                }
            }

            // License & Plan Section
            section { class: "bg-[#111111] border border-[#202020] rounded-xl p-5 flex flex-col gap-3 shadow-xl",
                div { class: "flex items-center justify-between",
                    h2 { class: "text-xs font-semibold uppercase tracking-wider text-neutral-400",
                        "License & Plan"
                    }
                    span { class: "px-2 py-0.5 rounded text-[10px] font-mono font-semibold bg-[#1a1a1a] border border-[#2a2a2a] text-neutral-200 uppercase",
                        "{active_tier}"
                    }
                }
                div { class: "bg-[#121212] border border-[#222222] rounded-xl p-4 flex flex-col gap-3",
                    if let Some(msg) = license_feedback.read().as_ref() {
                        div { class: "text-xs font-mono text-neutral-300 bg-[#181818] border border-[#2a2a2a] rounded-lg px-3 py-2",
                            "{msg}"
                        }
                    }
                    div { class: "flex items-center gap-2",
                        input {
                            key: "license-key-input-{license_key_input.revision}",
                            class: "flex-1 bg-[#141414] border border-[#262626] rounded-lg px-3 py-2 text-xs text-neutral-100 placeholder-neutral-600 focus:outline-none focus:border-cyan-500 font-mono transition-colors",
                            r#type: "password",
                            placeholder: "UNVN-...",
                            initial_value: "{license_key_input.display}",
                            oninput: move |evt| license_key_input.capture(evt.value()),
                        }
                        button {
                            class: "px-3.5 py-2 rounded-lg bg-[#1c1c1c] hover:bg-[#262626] text-neutral-100 border border-[#2e2e2e] text-xs font-medium cursor-pointer transition-colors disabled:opacity-50",
                            disabled: *license_busy.read(),
                            onclick: move |_| {
                                let key = license_key_input.draft.read().trim().to_string();
                                if key.is_empty() {
                                    license_feedback.set(Some("[UE-02000001] Enter a license key first.".to_string()));
                                    return;
                                }
                                license_busy.set(true);
                                license_feedback.set(None);
                                spawn(async move {
                                    let res = tokio::spawn(async move { LicenseService::activate(&key).await })
                                        .await
                                        .unwrap_or_else(|_| {
                                            Err(uneven_core::UnevenError::ConfigError(
                                                "[UE-01999999] License activation failed.".to_string(),
                                            ))
                                        });
                                    match res {
                                        Ok(cache) => {
                                            state.write().license_tier = cache.tier.clone();
                                            license_key_input.clear();
                                            license_feedback.set(Some(format!(
                                                "License active: {} ({} seat(s)).",
                                                cache.tier.to_uppercase(),
                                                cache.seats
                                            )));
                                        }
                                        Err(e) => {
                                            license_feedback.set(Some(e.to_string()));
                                        }
                                    }
                                    license_busy.set(false);
                                });
                            },
                            "Activate"
                        }
                        if active_tier != "free" {
                            button {
                                class: "px-3 py-2 rounded-lg bg-rose-950/30 hover:bg-rose-950/60 text-rose-400 border border-rose-800/40 text-xs font-mono cursor-pointer transition-colors disabled:opacity-50",
                                disabled: *license_busy.read(),
                                onclick: move |_| {
                                    license_busy.set(true);
                                    license_feedback.set(None);
                                    spawn(async move {
                                        let res = tokio::spawn(async move { LicenseService::deactivate().await })
                                            .await
                                            .unwrap_or_else(|_| {
                                                Err(uneven_core::UnevenError::ConfigError(
                                                    "[UE-01999999] License deactivation failed.".to_string(),
                                                ))
                                            });
                                        match res {
                                            Ok(_) => {
                                                state.write().license_tier = "free".to_string();
                                                license_feedback.set(Some("License deactivated. Running on FREE tier.".to_string()));
                                            }
                                            Err(e) => {
                                                license_feedback.set(Some(e.to_string()));
                                            }
                                        }
                                        license_busy.set(false);
                                    });
                                },
                                "Deactivate"
                            }
                        }
                    }
                }
            }
        }
    }
}
