//! Per-project hours view: weekly work sessions, category breakdown, and CSV export.

use std::cmp::Reverse;

use chrono::{Datelike, Days, NaiveDate};
use maud::{Markup, html};

use crate::domain::ProjectIndex;
use crate::domain::schedule::short;
use crate::model::WorkCategory;

use crate::render::layout::{self, Chrome, Nav, Tab};
use crate::render::routes::{self, Ctx, HOURS_GOAL};

/// How many weeks of history to show.
const HISTORY_WEEKS: u64 = 12;

/// Format minutes as decimal hours: 90 → "1.5h", 60 → "1h", 0 → "–".
fn fmt_mins(m: u32) -> String {
    if m == 0 {
        return "–".into();
    }
    let h = m as f32 / 60.0;
    if h.fract() < 0.05 {
        format!("{}h", h.round() as u32)
    } else {
        format!("{h:.1}h")
    }
}

pub fn page(ctx: &Ctx, p: &ProjectIndex) -> Markup {
    let today = ctx.site.clock.today;
    let week_start = today - Days::new(today.weekday().num_days_from_monday() as u64);

    // Collect the last HISTORY_WEEKS weeks (most recent first).
    let weeks: Vec<NaiveDate> = (0..HISTORY_WEEKS)
        .map(|i| week_start - Days::new(i * 7))
        .collect();

    let total_mins = p.total_work_minutes();

    let content = html! {
        div.hours-view {
            section aria-labelledby="weekly-hours" {
                div.sec-head {
                    h2.section-label id="weekly-hours" { "Weekly hours" }
                    div.hours-meta {
                        span.mono.dim { "Goal: " (HOURS_GOAL) "h / week" }
                        @if total_mins > 0 {
                            span.mono.hours-total-all { "Total all time: " strong { (fmt_mins(total_mins)) } }
                        }
                    }
                }
                a.btn.secondary href=(ctx.href(&routes::timesheet_csv(&p.slug))) download {
                    "↓ Export CSV"
                }
                div.hours-table {
                    div.hours-thead {
                        span { "Week" }
                        span { "Total" }
                        span { "Dev" }
                        span { "Content" }
                        span { "Study" }
                        span { "Admin" }
                    }
                    @for ws in &weeks {
                        @let mins = p.weekly_work_minutes(*ws);
                        @let hours_f = mins as f32 / 60.0;
                        @let by_cat = p.weekly_work_by_category(*ws);
                        @let under = mins > 0 && hours_f < HOURS_GOAL as f32;
                        @let dev_mins = *by_cat.get(&WorkCategory::Development).unwrap_or(&0);
                        @let content_mins = *by_cat.get(&WorkCategory::Content).unwrap_or(&0);
                        @let study_mins = *by_cat.get(&WorkCategory::Study).unwrap_or(&0);
                        @let admin_mins = *by_cat.get(&WorkCategory::Admin).unwrap_or(&0);
                        div.hours-row.under[under] {
                            span.hours-week {
                                (short(*ws))
                                @if *ws == week_start { span.mono.dim { " ←" } }
                            }
                            span.hours-total.under[under] {
                                (fmt_mins(mins))
                                @if under { span.hours-warn title=(format!("Under {}h goal", HOURS_GOAL)) { " ⚠" } }
                            }
                            span { (fmt_mins(dev_mins)) }
                            span { (fmt_mins(content_mins)) }
                            span { (fmt_mins(study_mins)) }
                            span { (fmt_mins(admin_mins)) }
                        }
                    }
                }
            }
            (task_hours_section(ctx, p, week_start))
            (task_hours_alltime_section(ctx, p))
        }
    };

    layout::page(
        ctx,
        Chrome {
            nav: Nav::Project(p, Tab::Hours),
            title: format!("{} · Hours", p.name),
            subtitle: String::new(),
            filter: false,
            new_task_parent: None,
        },
        content,
    )
}

fn task_hours_section(ctx: &Ctx, p: &ProjectIndex, week_start: NaiveDate) -> Markup {
    let task_mins = p.task_minutes_in_week(week_start);
    if task_mins.is_empty() {
        return html! {};
    }

    let mut rows: Vec<(usize, u32)> = task_mins
        .iter()
        .filter_map(|(id, &mins)| p.get(id).map(|i| (i, mins)))
        .collect();
    rows.sort_by_key(|&(_, m)| Reverse(m));

    html! {
        section aria-labelledby="task-hours" {
            h2.section-label id="task-hours" { "This week · by task" }
            div.hours-tasks {
                @for (i, mins) in &rows {
                    @let n = p.node(*i);
                    @let h = *mins as f32 / 60.0;
                    @let display = if h.fract() == 0.0 { format!("{}h", h as u32) } else { format!("{h:.1}h") };
                    div.hours-task-row {
                        a href=(crate::render::components::task_link(ctx, p, *i)) { (n.task.title.as_str()) }
                        span.mono.dim { (display) }
                    }
                }
            }
        }
    }
}

fn task_hours_alltime_section(ctx: &Ctx, p: &ProjectIndex) -> Markup {
    let all_mins = p.task_all_time_minutes();
    if all_mins.is_empty() {
        return html! {};
    }
    let mut rows: Vec<(usize, u32)> = all_mins
        .iter()
        .filter_map(|(id, &mins)| p.get(id).map(|i| (i, mins)))
        .collect();
    rows.sort_by_key(|&(_, m)| Reverse(m));
    let total: u32 = all_mins.values().sum();

    html! {
        section aria-labelledby="task-hours-total" {
            div.sec-head {
                h2.section-label id="task-hours-total" { "All time · by task" }
                span.mono.dim { "Total: " strong { (fmt_mins(total)) } }
            }
            div.hours-tasks {
                @for (i, mins) in &rows {
                    @let n = p.node(*i);
                    div.hours-task-row {
                        a href=(crate::render::components::task_link(ctx, p, *i)) { (n.task.title.as_str()) }
                        span.mono.dim { (fmt_mins(*mins)) }
                    }
                }
            }
        }
    }
}

/// Generate a CSV string of all work log entries for `p`.
/// Columns: date, minutes, hours, category, task_id, task_title, description
pub fn csv(p: &ProjectIndex) -> String {
    use crate::model::LogKind;
    let mut out = String::from("date,minutes,hours,category,task_id,task_title,description\n");
    // log is newest-first; for CSV, oldest-first is more natural.
    let mut entries: Vec<_> = p.log.iter().filter(|e| e.kind == LogKind::Work).collect();
    entries.sort_by_key(|e| e.at);
    for e in entries {
        let date = e.at.format("%Y-%m-%d");
        let mins = e.minutes.unwrap_or(0);
        let hours = mins as f32 / 60.0;
        let cat = e.category.map_or("", |c| match c {
            WorkCategory::Development => "development",
            WorkCategory::Content => "content",
            WorkCategory::Study => "study",
            WorkCategory::Admin => "admin",
        });
        let (task_id, task_title) = e
            .task
            .as_deref()
            .and_then(|id| p.get(id).map(|i| (id, p.node(i).task.title.as_str())))
            .unwrap_or(("", ""));
        let desc = e.text.replace('"', "\"\"");
        let task_title_esc = task_title.replace('"', "\"\"");
        out += &format!(
            "{date},{mins},{hours:.2},{cat},{task_id},\"{task_title_esc}\",\"{desc}\"\n"
        );
    }
    out
}
