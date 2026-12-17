use js_sys::Function;
use opencode_kit::model::{AutomationTrigger, Pending, Transcript, parse_messages};
use rune::{App, AppHandle, AppSpec, Cx, El, TextEdit, Tracked, Tx, col, spacer};
use serde_json::{Value, json};
use session_view::{
    TimelineHost, ViewState,
    composer::{self, ComposerHost},
    dock::{self, Dock, DockHost},
    palette::Pal,
};
use std::cell::RefCell;
use wasm_bindgen::prelude::*;

thread_local! {
    static APP: RefCell<Option<AppHandle<Pane>>> = const { RefCell::new(None) };
    static NOTIFY: RefCell<Option<Function>> = const { RefCell::new(None) };
    static PRESENTING: RefCell<Option<String>> = const { RefCell::new(None) };
}

fn notify(session: &str, action: &str, request: &str, body: &str) {
    NOTIFY.with_borrow(|callback| {
        if let Some(callback) = callback {
            let _ = callback.call4(
                &JsValue::NULL,
                &session.into(),
                &action.into(),
                &request.into(),
                &body.into(),
            );
        }
    });
}

struct Pane {
    talk: Tracked<Transcript>,
    running: Tracked<bool>,
    view: ViewState,
    knobs: rune_knobs::Knobs,
    clock: f64,
    edit: Tracked<TextEdit>,
    asks: Tracked<Vec<Pending>>,
    dock: Dock,
}

impl TimelineHost for Pane {
    fn is_session_live(&self, id: &str) -> bool {
        id == self.talk.session && *self.running
    }
    fn timeline_busy(&self, t: &Transcript) -> bool {
        self.is_session_live(&t.session)
    }
    fn knobs(&self) -> &rune_knobs::Knobs {
        &self.knobs
    }
    fn clock(&self) -> f64 {
        self.clock
    }
    fn now_ms(&self) -> i64 {
        js_sys::Date::now() as i64
    }
    fn active_session_id(&self) -> Option<&str> {
        Some(&self.talk.session)
    }
    fn transcript(&self, id: &str) -> Option<&Transcript> {
        (id == self.talk.session).then_some(&self.talk)
    }
    fn focus_composer(&mut self, tx: &mut Tx) {
        tx.focus("prompt", true);
    }
    session_view::delegate_view_state!(view);
}

impl ComposerHost for Pane {
    fn composer_edit(&self) -> &TextEdit {
        &self.edit
    }
    fn composer_edit_mut(&mut self) -> &mut TextEdit {
        &mut self.edit
    }
    fn composer_placeholder(&self) -> String {
        "Message OpenCode…".into()
    }
    fn composer_accepts_images(&self) -> bool {
        false
    }
    fn composer_toolbar_items(&self, _: &Pal, _: &str, _: bool) -> Vec<El> {
        vec![spacer().key("room").h(28.0).min_w(0.0)]
    }
    fn composer_face(&self, p: &Pal) -> Option<Vec<El>> {
        dock::face(self, p)
    }
    fn composer_face_bare(&self) -> bool {
        dock::bare(self)
    }
    fn composer_on_change(&mut self, tx: &mut Tx) {
        notify(&self.talk.session, "draft", "", &self.edit.text);
        tx.follow_edge();
    }
    fn composer_send(&mut self, _: &mut Tx) {
        if !self.edit.text.trim().is_empty() && self.asks.is_empty() {
            notify(&self.talk.session, "prompt", "", &self.edit.text);
        }
    }
    fn composer_stop(&mut self, _: &mut Tx) {
        notify(&self.talk.session, "stop", "", "");
    }
}

impl DockHost for Pane {
    fn dock(&self) -> &Dock {
        &self.dock
    }
    fn dock_mut(&mut self) -> &mut Dock {
        &mut self.dock
    }
    fn dock_pending(&self, id: &str) -> Vec<Pending> {
        self.asks
            .iter()
            .filter(|ask| ask.session() == id)
            .cloned()
            .collect()
    }
    fn dock_parent(&self, _: &str) -> Option<String> {
        None
    }
    fn dock_permission_menu(&self, _: &str, trigger: El) -> El {
        trigger.disabled(true)
    }
    fn dock_automation_schedule(&self, _: &AutomationTrigger) -> String {
        String::new()
    }
    fn dock_waiting(&self, _: &str) -> bool {
        false
    }
    fn dock_refocus(&self) -> bool {
        false
    }
    fn dock_reply_permission(&mut self, id: &str, decision: &str) {
        notify(&self.talk.session, "permission", id, decision);
    }
    fn dock_submit_form(&mut self, id: &str) {
        if let Some(Pending::Form { fields, .. }) = self.asks.iter().find(|ask| ask.id() == id)
            && let Some(answer) = self.dock.answer(id, fields)
        {
            notify(
                &self.talk.session,
                "form",
                id,
                &json!({"answer":answer}).to_string(),
            );
        }
    }
    fn dock_dismiss_form(&mut self, id: &str) {
        notify(&self.talk.session, "dismiss", id, "");
    }
}

fn draw(s: &Pane, cx: &mut Cx<Pane>) -> El {
    session_view::scroller::set_device_scale(cx.env().scale);
    let p = &session_view::palette::pal(cx.system_dark());
    col()
        .key("pane")
        .w_full()
        .h_full()
        .fill(p.bg_base)
        .child(session_view::timeline_area(
            s,
            p,
            &s.talk.session,
            Some(&s.talk),
            vec![],
            None,
        ))
        .child(composer::dock(s, p))
        .children(session_view::overlays(s, p, cx))
}

fn update(f: impl FnOnce(&mut Pane, &mut Tx) + Send + 'static) {
    APP.with_borrow(|handle| {
        if let Some(app) = handle {
            app.update(f)
        }
    });
}

#[wasm_bindgen]
pub fn command(key: String) {
    update(move |s, tx| {
        let scroll = format!("scroll-{}", s.talk.session);
        match key.as_str() {
            "i" if dock::question::asking(s).is_some() => {
                tx.focus(dock::question::initial_focus(s), true)
            }
            "i" if s.asks.is_empty() => tx.focus("prompt", true),
            "G" => tx.scroll_to_bottom(scroll),
            "u" => tx.scroll_page(scroll, -1),
            "d" => tx.scroll_page(scroll, 1),
            _ => (),
        }
    });
}

#[wasm_bindgen]
pub fn sent(id: String, text: String) {
    update(move |s, tx| {
        if s.talk.session == id && s.edit.text == text {
            let focused = s.edit.focused;
            *s.edit = TextEdit::new("");
            s.edit.focused = focused;
            tx.instant();
        }
    });
}

#[wasm_bindgen]
pub fn event(raw: &str) -> Result<(), JsError> {
    let e: Value = serde_json::from_str(raw)?;
    update(move |s, tx| {
        if let (Some(kind), Some(at)) = (e["type"].as_str(), e["created"].as_i64())
            && e["data"]["sessionID"].as_str() == Some(&s.talk.session)
        {
            s.talk.apply(kind, &e["data"], at);
            tx.follow_edge();
        }
    });
    Ok(())
}

#[wasm_bindgen]
pub fn show(
    id: String,
    page: &str,
    running: bool,
    draft: String,
    permissions: &str,
    forms: &str,
) -> Result<(), JsError> {
    let data: Value = serde_json::from_str(page)?;
    if !data["data"].is_array() {
        return Err(JsError::new("Invalid messages"));
    }
    let messages = parse_messages(&data);
    let mut asks =
        Pending::parse_permissions_bytes(permissions.as_bytes()).map_err(|e| JsError::new(&e))?;
    asks.extend(Pending::parse_forms_bytes(forms.as_bytes()).map_err(|e| JsError::new(&e))?);
    for ask in &mut asks {
        if ask.session() != id {
            return Err(JsError::new("Wrong session"));
        }
        match ask {
            // Only offer single-use approval in the preview. Advanced requests need the full UI.
            Pending::Permission {
                automation: None,
                can_save,
                ..
            } => *can_save = false,
            Pending::Form {
                secret: None,
                fields,
                ..
            } if !fields.is_empty() => (),
            _ => return Err(JsError::new("Requires full OpenCode")),
        }
    }
    update(move |s, tx| {
        let before = dock::shown(s);
        if id != s.talk.session {
            *s.edit = TextEdit::new(&draft);
            s.dock = Dock::default();
            tx.blur();
        }
        *s.running = running;
        *s.talk = Transcript::new(id, messages);
        *s.asks = asks;
        dock::permission::sync(s);
        if before != dock::shown(s) {
            dock::morph(s, tx);
        }
        tx.instant();
        PRESENTING.with(|slot| slot.replace(Some(s.talk.session.clone())));
    });
    Ok(())
}

#[wasm_bindgen]
pub fn close() {
    NOTIFY.with(|slot| slot.take());
    PRESENTING.with(|slot| slot.take());
    if let Some(app) = APP.with(|slot| slot.take()) {
        app.quit();
    }
}

#[wasm_bindgen(jspi)]
pub fn start(callback: Function) {
    static RUNNERS: std::sync::Once = std::sync::Once::new();
    RUNNERS.call_once(rune::task::start_runners);
    NOTIFY.with(|slot| slot.replace(Some(callback)));
    let spec = AppSpec {
        families: ("Inter", "OpenMono"),
        setup: Some(|s: &mut Pane, wake| s.view.setup(wake, false)),
        poll: Some(|s, now, tx| {
            s.clock = now;
            session_view::poll(s, now, tx)
        }),
        on_key: Some(|s, ev, tx| {
            dock::question::asking(s).is_some() && dock::question::key(s, ev, tx)
        }),
        ..AppSpec::new(
            "Chat",
            (900., 650.),
            || Pane {
                talk: Tracked::new(Transcript::new(String::new(), vec![])),
                running: Tracked::new(false),
                knobs: Default::default(),
                view: ViewState::default(),
                clock: 0.,
                edit: Tracked::new(TextEdit::new("")),
                asks: Tracked::new(Vec::new()),
                dock: Dock::default(),
            },
            draw,
        )
    };
    let app = App::new(spec)
        .canvas_id("vltra-pane")
        .preserve_host_focus(true)
        .cpu_first(rune::CpuFirst::Only)
        // Never uncover the old pixels under a new session's title.
        .on_frame_drawn(|_| {
            if let Some(id) = PRESENTING.with(|slot| slot.take()) {
                notify(&id, "ready", "", "");
            }
        })
        .font_url("/rune/fonts/InterVariable.woff2")
        .font_url("/rune/fonts/OpenMono-Regular.woff2")
        .font_url("/rune/fonts/OpenMono-Bold.woff2")
        .font_url("/rune/fonts/OpenMono-Italic.woff2");
    APP.with(|slot| slot.replace(Some(app.handle())));
    app.run();
}
