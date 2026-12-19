//! The public journal page: end-of-day reflections, newest first.
//!
//! Collects all `LogKind::Reflection` entries across public projects,
//! groups them by calendar date, and renders them as a readable log.

use chrono::NaiveDate;
use maud::{Markup, html};

use crate::domain::ProjectIndex;
use crate::model::LogKind;
use crate::render::layout::{self, PublicNav};
use crate::render::routes::Ctx;
use crate::domain::schedule::long;

use super::public::status_pill;

const ENTRY_LIMIT: usize = 90;

pub fn page(ctx: &Ctx) -> Markup {
    let site = ctx.site;
    let projects: Vec<&ProjectIndex> = site.projects.iter().filter(|p| p.public).collect();

    // Collect (date, project_name, text) for every reflection entry.
    let mut entries: Vec<(NaiveDate, &str, &str)> = projects
        .iter()
        .flat_map(|p| {
            p.log.iter().filter_map(move |e| {
                if e.kind == LogKind::Reflection {
                    Some((e.at.date(), p.name.as_str(), e.text.as_str()))
                } else {
                    None
                }
            })
        })
        .collect();

    // Newest first.
    entries.sort_by(|a, b| b.0.cmp(&a.0));
    entries.truncate(ENTRY_LIMIT);

    // Group into days: Vec<(date, Vec<(project_name, text)>)>
    let mut days: Vec<(NaiveDate, Vec<(&str, &str)>)> = Vec::new();
    for (date, project, text) in &entries {
        match days.last_mut() {
            Some((d, list)) if *d == *date => list.push((project, text)),
            _ => days.push((*date, vec![(project, text)])),
        }
    }

    let many_projects = projects.len() > 1;
    let today = site.clock.today;

    let content = html! {
        div.wrap.stack {
            section.hero aria-labelledby="title" {
                p.hero-date { "Journal" }
                h1 id="title" { "End-of-day reflections" }
                p.lede {
                    @if entries.is_empty() {
                        "No reflections yet. Write one at clock-out time and it will appear here."
                    } @else {
                        (entries.len()) " " (if entries.len() == 1 { "entry" } else { "entries" })
                        " across " (days.len()) " " (if days.len() == 1 { "day" } else { "days" }) "."
                    }
                }
            }
            @if !days.is_empty() {
                section aria-label="Reflection log" {
                    ol.plain.journal-list {
                        @for (date, notes) in &days {
                            li.journal-day {
                                (day_heading(*date, today))
                                @for (proj, text) in notes {
                                    div.journal-entry {
                                        @if many_projects {
                                            span.journal-project.mono { (proj) }
                                        }
                                        p.journal-text { (text) }
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    };
    layout::public_page(ctx, PublicNav::Journal, status_pill(ctx), content)
}

fn day_heading(date: NaiveDate, today: NaiveDate) -> Markup {
    let label = match (today - date).num_days() {
        0 => "Today".to_string(),
        1 => "Yesterday".to_string(),
        _ => long(date),
    };
    html! {
        h2.journal-date {
            time datetime=(date.to_string()) { (label) }
        }
    }
}
