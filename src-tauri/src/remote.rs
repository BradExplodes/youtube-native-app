//! Phone remote: control the app from a phone on the same Wi-Fi.
//!
//! When it's on (Settings → Phone remote, off by default) the app runs a small web
//! server on the local network, port `PORT`. It serves the phone page (the `/remote`
//! route of our own UI, from the app's built-in files) and a small API for it.
//!
//! Pairing happens only while Settings' "Pair a phone" dialog is open: the phone
//! either scans a QR code holding a one-time secret, or types the 4-digit code shown
//! on the PC. Either gets it a long-lived token, which it keeps; we keep only a hash
//! of it in `remote-devices.json`. Every other API call needs that token.
//!
//! Only requests from the local network are answered, and nothing here talks to the
//! internet: commands go to the player through the same path as the app's buttons.

use std::{
    convert::Infallible,
    net::{IpAddr, Ipv4Addr, SocketAddr, UdpSocket},
    sync::{Arc, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use axum::{
    Json, Router,
    extract::{ConnectInfo, Extension, Request, State},
    http::{HeaderMap, HeaderValue, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{
        IntoResponse, Redirect, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use futures_util::stream::{self, Stream};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{broadcast, watch};

/// Fixed, so a phone's home-screen link keeps working across restarts.
pub const PORT: u16 = 47820;
/// How long a pairing code / QR code stays valid.
const PAIR_TTL: Duration = Duration::from_secs(5 * 60);
/// Wrong attempts before the code is replaced with a new one.
const MAX_TRIES: u32 = 5;
/// Replaced codes before pairing stops altogether (until the dialog is opened again),
/// so a 4-digit code can't be guessed by trying over and over.
const MAX_ROUNDS: u32 = 3;
/// How long a home-screen handoff link stays usable (see `api_handoff`).
const HANDOFF_TTL: Duration = Duration::from_secs(30 * 60);
/// Last-seen times are saved to disk at most this often per phone.
const SEEN_SAVE_GAP: u64 = 60 * 60;
/// Player commands a phone may send (a subset of `player::send_command`'s).
const COMMANDS: &[&str] = &[
    "play", "pause", "toggle", "next", "previous", "seek", "seekBy", "volume", "rate",
    "queueJump", "repeat", "shuffle", "load",
];
const MAIN_LABEL: &str = "main";

pub struct Remote {
    inner: Mutex<Inner>,
    /// Player updates for the phones' event streams, already as JSON text.
    events: broadcast::Sender<Arc<str>>,
}

#[derive(Default)]
struct Inner {
    /// Set while the server runs; sending `true` stops it.
    stop: Option<watch::Sender<bool>>,
    /// Why the server couldn't start, for Settings.
    error: Option<String>,
    pairing: Option<Pairing>,
    devices: Vec<Device>,
    handoffs: Vec<Handoff>,
}

/// A one-time link that moves a phone's pairing to its home-screen app (iPhones keep
/// that app's storage apart from Safari's, so it would otherwise have to pair again).
struct Handoff {
    secret: String,
    device_id: String,
    expires: Instant,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Device {
    id: String,
    name: String,
    /// SHA-256 of the phone's token (the token itself is never stored here).
    token_hash: String,
    paired_at: u64,
    last_seen: u64,
}

pub fn init(app: &AppHandle) {
    let devices = devices_file(app)
        .and_then(|f| std::fs::read_to_string(f).ok())
        .and_then(|text| serde_json::from_str::<Vec<Device>>(&text).ok())
        .unwrap_or_default();
    let (events, _) = broadcast::channel(64);
    app.manage(Remote {
        inner: Mutex::new(Inner { devices, ..Default::default() }),
        events,
    });
    if crate::settings::get(app).phone_remote {
        set_enabled(app, true);
    }
}

fn devices_file(app: &AppHandle) -> Option<std::path::PathBuf> {
    app.path()
        .app_local_data_dir()
        .ok()
        .map(|dir| dir.join("remote-devices.json"))
}

fn save_devices(app: &AppHandle, devices: &[Device]) {
    if let Some(f) = devices_file(app) {
        let _ = std::fs::create_dir_all(f.parent().unwrap_or(&f));
        let text = serde_json::to_string_pretty(devices).unwrap_or_default();
        if let Err(e) = std::fs::write(&f, text) {
            log::warn!("[remote] couldn't write {}: {e}", f.display());
        }
    }
}

fn shared(app: &AppHandle) -> tauri::State<'_, Remote> {
    app.state::<Remote>()
}

/// Called with every player update (player.rs). Cheap when no phone is listening.
pub fn broadcast(app: &AppHandle, kind: &str, data: &Value) {
    let Some(remote) = app.try_state::<Remote>() else {
        return;
    };
    if remote.events.receiver_count() > 0 {
        let text = json!({ "kind": kind, "data": data }).to_string();
        let _ = remote.events.send(text.into());
    }
}

// ------------------------------------------------------------------ server

/// Start or stop the server (the Settings toggle, and at startup).
pub fn set_enabled(app: &AppHandle, on: bool) {
    let remote = shared(app);
    let mut inner = remote.inner.lock().unwrap();
    if !on {
        if let Some(stop) = inner.stop.take() {
            let _ = stop.send(true);
            log::info!("[remote] stopped");
        }
        inner.pairing = None;
        inner.error = None;
        drop(inner);
        emit_status(app);
        return;
    }
    if inner.stop.is_some() {
        return;
    }
    let (stop, stopped) = watch::channel(false);
    inner.stop = Some(stop);
    inner.error = None;
    drop(inner);

    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // A server that was only just stopped may still hold the port for a moment.
        let mut bound = None;
        for attempt in 0..5 {
            match tokio::net::TcpListener::bind((Ipv4Addr::UNSPECIFIED, PORT)).await {
                Ok(listener) => {
                    bound = Some(Ok(listener));
                    break;
                }
                Err(e) => {
                    bound = Some(Err(e));
                    if attempt < 4 {
                        tokio::time::sleep(Duration::from_millis(300)).await;
                    }
                }
            }
        }
        let listener = match bound {
            Some(Ok(listener)) => listener,
            Some(Err(e)) => {
                log::warn!("[remote] couldn't listen on port {PORT}: {e}");
                let remote = shared(&app);
                let mut inner = remote.inner.lock().unwrap();
                // Unless Settings already turned this server off (and maybe on again).
                if !*stopped.borrow() {
                    inner.stop = None;
                }
                inner.error = Some(format!("Port {PORT} is in use by another program."));
                drop(inner);
                emit_status(&app);
                return;
            }
            None => return,
        };
        log::info!("[remote] listening on port {PORT}");
        emit_status(&app);
        let router = router(app.clone(), stopped.clone());
        let mut until = stopped.clone();
        let served = axum::serve(
            listener,
            router.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .with_graceful_shutdown(async move {
            let _ = until.wait_for(|stop| *stop).await;
        })
        .await;
        if let Err(e) = served {
            log::warn!("[remote] server failed: {e}");
        }
    });
}

fn router(app: AppHandle, stopped: watch::Receiver<bool>) -> Router {
    let api = Router::new()
        .route("/api/state", get(api_state))
        .route("/api/events", get(api_events))
        .route("/api/cmd", post(api_cmd))
        .route("/api/browse", post(api_browse))
        .route("/api/handoff", post(api_handoff))
        .layer(middleware::from_fn_with_state(app.clone(), require_token))
        .layer(Extension(Stopped(stopped)));
    Router::new()
        .route("/api/pair", post(api_pair))
        .merge(api)
        .fallback(get(static_file))
        .layer(middleware::from_fn(local_only))
        .with_state(app)
}

#[derive(Clone)]
struct Stopped(watch::Receiver<bool>);

/// The device a request's token belongs to.
#[derive(Clone)]
struct DeviceId(String);

fn error(status: StatusCode, message: &str) -> Response {
    (status, Json(json!({ "error": message }))).into_response()
}

/// Requests from this computer or the local network only.
async fn local_only(ConnectInfo(addr): ConnectInfo<SocketAddr>, req: Request, next: Next) -> Response {
    if is_local(addr.ip()) {
        next.run(req).await
    } else {
        log::warn!("[remote] refused a request from {}", addr.ip());
        StatusCode::FORBIDDEN.into_response()
    }
}

fn is_local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v4) => v4.is_loopback() || v4.is_private() || v4.is_link_local(),
        IpAddr::V6(v6) => match v6.to_ipv4_mapped() {
            Some(v4) => is_local(IpAddr::V4(v4)),
            None => {
                let first = v6.segments()[0];
                v6.is_loopback() || (first & 0xfe00) == 0xfc00 || (first & 0xffc0) == 0xfe80
            }
        },
    }
}

async fn require_token(State(app): State<AppHandle>, mut req: Request, next: Next) -> Response {
    let token = req
        .headers()
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(str::trim);
    match token.and_then(|t| check_token(&app, t)) {
        Some(id) => {
            req.extensions_mut().insert(DeviceId(id));
            next.run(req).await
        }
        None => error(StatusCode::UNAUTHORIZED, "This phone isn't paired."),
    }
}

/// The paired device holding `token`, noting that it was seen.
fn check_token(app: &AppHandle, token: &str) -> Option<String> {
    let hash = hash_token(token);
    let remote = shared(app);
    let mut inner = remote.inner.lock().unwrap();
    let now = now_secs();
    let device = inner
        .devices
        .iter_mut()
        .find(|d| ct_eq(d.token_hash.as_bytes(), hash.as_bytes()))?;
    let id = device.id.clone();
    let save = now.saturating_sub(device.last_seen) >= SEEN_SAVE_GAP;
    device.last_seen = now;
    if save {
        save_devices(app, &inner.devices);
    }
    Some(id)
}

fn device_exists(app: &AppHandle, id: &str) -> bool {
    shared(app).inner.lock().unwrap().devices.iter().any(|d| d.id == id)
}

// ------------------------------------------------------------------ API

#[derive(Deserialize)]
struct PairRequest {
    secret: Option<String>,
    code: Option<String>,
    handoff: Option<String>,
    /// What the phone thinks it is, when its browser hides that (iPhones asking for
    /// desktop sites say "Macintosh"). Only names from `DEVICE_NAMES` are used.
    name: Option<String>,
}

const DEVICE_NAMES: &[&str] = &["iPhone", "iPad", "Android phone", "Android tablet", "Mac", "Windows PC", "Browser"];

async fn api_pair(State(app): State<AppHandle>, headers: HeaderMap, Json(body): Json<PairRequest>) -> Response {
    if let Some(handoff) = &body.handoff {
        return pair_by_handoff(&app, handoff);
    }
    let by = match (&body.secret, &body.code) {
        (Some(secret), _) => PairBy::Secret(secret),
        (None, Some(code)) => PairBy::Code(code),
        _ => return error(StatusCode::BAD_REQUEST, "Send a pairing code."),
    };
    let user_agent = headers
        .get(header::USER_AGENT)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default();

    let remote = shared(&app);
    let mut inner = remote.inner.lock().unwrap();
    let Some(pairing) = inner.pairing.as_mut() else {
        return error(
            StatusCode::FORBIDDEN,
            "Open Settings → Phone remote → Pair a phone on your PC first.",
        );
    };
    match pairing.check(by, Instant::now()) {
        Ok(()) => {}
        Err(e) => {
            let (status, message) = match e {
                PairError::Expired => (StatusCode::FORBIDDEN, "That code has expired. Use the new one on your PC."),
                PairError::Wrong => (StatusCode::FORBIDDEN, "That code isn't right."),
                PairError::Replaced => (StatusCode::FORBIDDEN, "Too many wrong tries. Your PC now shows a new code."),
                PairError::Locked => (StatusCode::FORBIDDEN, "Too many wrong tries. Pairing has stopped on your PC."),
            };
            match e {
                PairError::Locked => {
                    inner.pairing = None;
                    drop(inner);
                    log::warn!("[remote] pairing stopped after too many wrong codes");
                    let _ = app.emit_to(MAIN_LABEL, "remote://pairing", Value::Null);
                }
                PairError::Replaced => {
                    let info = pair_info(inner.pairing.as_ref().unwrap());
                    drop(inner);
                    let _ = app.emit_to(MAIN_LABEL, "remote://pairing", info);
                }
                _ => {}
            }
            return error(status, message);
        }
    }

    // Paired before (scanned again, say): replace that pairing rather than list it twice.
    let previous = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.strip_prefix("Bearer "))
        .map(|t| hash_token(t.trim()));
    if let Some(previous) = previous {
        inner.devices.retain(|d| !ct_eq(d.token_hash.as_bytes(), previous.as_bytes()));
    }

    let token = random_hex(32);
    let base = body
        .name
        .as_deref()
        .and_then(|n| DEVICE_NAMES.iter().find(|known| **known == n).copied())
        .unwrap_or_else(|| device_name(user_agent));
    let taken = |n: &str| inner.devices.iter().any(|d| d.name == n);
    let mut name = base.to_owned();
    let mut i = 2;
    while taken(&name) {
        name = format!("{base} {i}");
        i += 1;
    }
    let now = now_secs();
    inner.devices.push(Device {
        id: random_hex(8),
        name: name.clone(),
        token_hash: hash_token(&token),
        paired_at: now,
        last_seen: now,
    });
    inner.pairing = None;
    save_devices(&app, &inner.devices);
    drop(inner);
    log::info!("[remote] paired {name}");
    let _ = app.emit_to(MAIN_LABEL, "remote://paired", json!({ "name": name }));
    Json(json!({ "token": token, "name": name })).into_response()
}

/// The home-screen app's first start: swap a handoff link for its own token, taking
/// over the pairing (and name) of the browser tab that made the link.
fn pair_by_handoff(app: &AppHandle, secret: &str) -> Response {
    let remote = shared(app);
    let mut inner = remote.inner.lock().unwrap();
    let now = Instant::now();
    inner.handoffs.retain(|h| h.expires > now);
    let Some(at) = inner
        .handoffs
        .iter()
        .position(|h| ct_eq(h.secret.as_bytes(), secret.trim().as_bytes()))
    else {
        return error(StatusCode::FORBIDDEN, "That link has expired. Pair this phone again.");
    };
    let handoff = inner.handoffs.remove(at);
    let Some(device) = inner.devices.iter_mut().find(|d| d.id == handoff.device_id) else {
        return error(StatusCode::FORBIDDEN, "This phone was removed on your PC. Pair it again.");
    };
    let token = random_hex(32);
    device.token_hash = hash_token(&token);
    device.last_seen = now_secs();
    let name = device.name.clone();
    save_devices(app, &inner.devices);
    drop(inner);
    log::info!("[remote] {name} moved to its home-screen app");
    // The browser tab's token no longer works: end its event stream.
    broadcast(app, "devices", &Value::Null);
    Json(json!({ "token": token, "name": name })).into_response()
}

/// A one-time link for "Add to Home Screen", so the home-screen app starts paired.
async fn api_handoff(State(app): State<AppHandle>, Extension(DeviceId(id)): Extension<DeviceId>) -> Response {
    let secret = random_hex(16);
    let remote = shared(&app);
    let mut inner = remote.inner.lock().unwrap();
    let now = Instant::now();
    inner.handoffs.retain(|h| h.expires > now && h.device_id != id);
    inner.handoffs.push(Handoff { secret: secret.clone(), device_id: id, expires: now + HANDOFF_TTL });
    Json(json!({ "secret": secret })).into_response()
}

async fn api_state(State(app): State<AppHandle>) -> Response {
    Json(crate::player::snapshot(&app)).into_response()
}

/// Server-sent events: the current state first, then every player update. Ends when
/// the server stops or this phone is removed in Settings.
async fn api_events(
    State(app): State<AppHandle>,
    Extension(DeviceId(id)): Extension<DeviceId>,
    Extension(Stopped(stopped)): Extension<Stopped>,
) -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let rx = shared(&app).events.subscribe();
    let first = json!({ "kind": "snapshot", "data": crate::player::snapshot(&app) }).to_string();
    let state = (Some(first), rx, stopped, app, id);
    let events = stream::unfold(state, |(first, mut rx, mut stopped, app, id)| async move {
        if let Some(first) = first {
            return Some((Ok(Event::default().data(first)), (None, rx, stopped, app, id)));
        }
        loop {
            let msg = tokio::select! {
                msg = rx.recv() => msg,
                _ = stopped.wait_for(|stop| *stop) => return None,
            };
            match msg {
                Ok(text) => {
                    if !device_exists(&app, &id) {
                        return None;
                    }
                    let event = Event::default().data(text.as_ref());
                    return Some((Ok(event), (None, rx, stopped, app, id)));
                }
                Err(broadcast::error::RecvError::Lagged(_)) => continue,
                Err(broadcast::error::RecvError::Closed) => return None,
            }
        }
    });
    Sse::new(events).keep_alive(KeepAlive::default())
}

async fn api_cmd(State(app): State<AppHandle>, Json(cmd): Json<Value>) -> Response {
    let action = cmd.get("action").and_then(Value::as_str).unwrap_or_default();
    if !COMMANDS.contains(&action) {
        return error(StatusCode::BAD_REQUEST, "That isn't something the remote can do.");
    }
    match crate::player::send_command(&app, cmd) {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => error(StatusCode::SERVICE_UNAVAILABLE, &e),
    }
}

/// A YouTube Music page (Home, a playlist, an artist…) or a search, answered with the
/// raw response: the phone parses it with the same code as our UI. Same requests as
/// `library::browse`, which keeps only the fields it knows.
async fn api_browse(State(app): State<AppHandle>, Json(request): Json<Value>) -> Response {
    let pending = app.state::<crate::library::Pending>();
    match crate::library::fetch(&app, &pending, request).await {
        Ok(raw) => Json(raw).into_response(),
        Err(e) => error(StatusCode::BAD_GATEWAY, &e),
    }
}

/// The phone page and its files, from the app's own built-in UI files. Only the
/// `/remote` page is served as HTML: the desktop UI itself isn't meant for a phone.
async fn static_file(State(app): State<AppHandle>, uri: Uri) -> Response {
    let path = uri.path();
    if path == "/" {
        return Redirect::temporary("/remote").into_response();
    }
    if path.starts_with("/api/") {
        return StatusCode::NOT_FOUND.into_response();
    }
    // The UI is one page (index.html) that shows /remote when opened at that address.
    let page = path == "/remote" || path == "/remote/";
    let file = if page { "/index.html" } else { path };
    let Some(asset) = app.asset_resolver().get(file.to_owned()) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    // Built apps answer missing files with index.html: not for us.
    if asset.mime_type().starts_with("text/html") != page {
        return StatusCode::NOT_FOUND.into_response();
    }
    let mut res = asset.bytes().to_vec().into_response();
    let headers = res.headers_mut();
    if let Ok(v) = HeaderValue::from_str(asset.mime_type()) {
        headers.insert(header::CONTENT_TYPE, v);
    }
    // The lock-screen controls play a silent sound the page makes itself (a blob: URL).
    let csp = asset.csp_header().map(|c| format!("{c}; media-src 'self' blob:"));
    if let Some(csp) = csp.and_then(|c| HeaderValue::from_str(&c).ok()) {
        headers.insert(header::CONTENT_SECURITY_POLICY, csp);
    }
    let cache = if path.starts_with("/_app/immutable/") {
        "public, max-age=31536000, immutable"
    } else {
        "no-cache"
    };
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static(cache));
    headers.insert("x-content-type-options", HeaderValue::from_static("nosniff"));
    headers.insert("referrer-policy", HeaderValue::from_static("no-referrer"));
    res
}

// ------------------------------------------------------------------ pairing

struct Pairing {
    /// In the QR code's link (after `#`, so it's never sent as part of a URL).
    secret: String,
    /// The 4 digits shown on the PC.
    code: String,
    tries: u32,
    rounds: u32,
    expires: Instant,
}

enum PairBy<'a> {
    Secret(&'a str),
    Code(&'a str),
}

#[derive(Debug, PartialEq)]
enum PairError {
    Expired,
    Wrong,
    /// Too many wrong tries: there's a new code.
    Replaced,
    /// Too many replaced codes: pairing has stopped.
    Locked,
}

impl Pairing {
    fn new(now: Instant) -> Self {
        Self {
            secret: random_hex(16),
            code: random_code(),
            tries: 0,
            rounds: 0,
            expires: now + PAIR_TTL,
        }
    }

    fn check(&mut self, by: PairBy, now: Instant) -> Result<(), PairError> {
        if now >= self.expires {
            return Err(PairError::Expired);
        }
        let ok = match by {
            PairBy::Secret(s) => ct_eq(s.trim().as_bytes(), self.secret.as_bytes()),
            PairBy::Code(c) => ct_eq(c.trim().as_bytes(), self.code.as_bytes()),
        };
        if ok {
            return Ok(());
        }
        self.tries += 1;
        if self.tries < MAX_TRIES {
            return Err(PairError::Wrong);
        }
        self.rounds += 1;
        if self.rounds >= MAX_ROUNDS {
            return Err(PairError::Locked);
        }
        // New secret too: the old QR code goes with the old digits.
        *self = Self { rounds: self.rounds, ..Self::new(now) };
        Err(PairError::Replaced)
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PairInfo {
    /// What the phone opens, e.g. http://192.168.1.20:47820/remote
    address: String,
    code: String,
    /// The QR code (for `address` plus the secret) as an SVG image.
    qr_svg: String,
    expires_in_secs: u64,
}

fn address() -> String {
    let ip = lan_ip().unwrap_or(IpAddr::V4(Ipv4Addr::LOCALHOST));
    format!("http://{ip}:{PORT}/remote")
}

/// This computer's address on the local network: the one it would use to reach the
/// internet. (Connecting a UDP socket sends nothing; it only picks a route.)
fn lan_ip() -> Option<IpAddr> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).ok()?;
    socket.connect((Ipv4Addr::new(8, 8, 8, 8), 80)).ok()?;
    Some(socket.local_addr().ok()?.ip()).filter(|ip| !ip.is_unspecified())
}

fn pair_info(p: &Pairing) -> PairInfo {
    let address = address();
    let link = format!("{address}#pair={}", p.secret);
    let qr_svg = qrcode::QrCode::new(link.as_bytes())
        .map(|code| {
            code.render::<qrcode::render::svg::Color>()
                .min_dimensions(220, 220)
                .dark_color(qrcode::render::svg::Color("#000000"))
                .light_color(qrcode::render::svg::Color("#ffffff"))
                .build()
        })
        .unwrap_or_default();
    PairInfo {
        address,
        code: p.code.clone(),
        qr_svg,
        expires_in_secs: p.expires.saturating_duration_since(Instant::now()).as_secs(),
    }
}

// ------------------------------------------------------------------ helpers

fn random_bytes<const N: usize>() -> [u8; N] {
    let mut buf = [0u8; N];
    getrandom::fill(&mut buf).expect("no random numbers from the OS");
    buf
}

fn random_hex(bytes: usize) -> String {
    let buf = random_bytes::<32>();
    buf[..bytes.min(32)].iter().map(|b| format!("{b:02x}")).collect()
}

fn random_code() -> String {
    // Rejection sampling, so every code is equally likely.
    loop {
        let n = u16::from_le_bytes(random_bytes::<2>());
        if n < 60000 {
            return format!("{:04}", n % 10000);
        }
    }
}

fn hash_token(token: &str) -> String {
    format!("{:x}", Sha256::digest(token.as_bytes()))
}

/// Compare without stopping at the first difference (no timing hints).
fn ct_eq(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// A friendly name from the phone's browser, e.g. "iPhone".
fn device_name(user_agent: &str) -> &'static str {
    if user_agent.contains("iPhone") {
        "iPhone"
    } else if user_agent.contains("iPad") {
        "iPad"
    } else if user_agent.contains("Android") {
        if user_agent.contains("Mobile") {
            "Android phone"
        } else {
            "Android tablet"
        }
    } else if user_agent.contains("Macintosh") {
        "Mac"
    } else if user_agent.contains("Windows") {
        "Windows PC"
    } else {
        "Browser"
    }
}

// ------------------------------------------------------------------ Settings commands

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    running: bool,
    error: Option<String>,
    address: String,
}

fn status(app: &AppHandle) -> Status {
    let remote = shared(app);
    let inner = remote.inner.lock().unwrap();
    Status {
        running: inner.stop.is_some(),
        error: inner.error.clone(),
        address: address(),
    }
}

fn emit_status(app: &AppHandle) {
    let _ = app.emit_to(MAIN_LABEL, "remote://status", status(app));
}

#[tauri::command]
pub fn remote_status(app: AppHandle) -> Status {
    status(&app)
}

/// Open pairing: a new code and QR code, valid for a few minutes.
#[tauri::command]
pub fn remote_pair_start(app: AppHandle) -> Result<PairInfo, String> {
    let remote = shared(&app);
    let mut inner = remote.inner.lock().unwrap();
    if inner.stop.is_none() {
        return Err("Turn on Phone remote first.".into());
    }
    let pairing = Pairing::new(Instant::now());
    let info = pair_info(&pairing);
    inner.pairing = Some(pairing);
    Ok(info)
}

#[tauri::command]
pub fn remote_pair_stop(app: AppHandle) {
    shared(&app).inner.lock().unwrap().pairing = None;
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeviceInfo {
    id: String,
    name: String,
    paired_at: u64,
    last_seen: u64,
}

#[tauri::command]
pub fn remote_devices(app: AppHandle) -> Vec<DeviceInfo> {
    shared(&app)
        .inner
        .lock()
        .unwrap()
        .devices
        .iter()
        .map(|d| DeviceInfo {
            id: d.id.clone(),
            name: d.name.clone(),
            paired_at: d.paired_at,
            last_seen: d.last_seen,
        })
        .collect()
}

/// Unpair a phone: its token stops working at once.
#[tauri::command]
pub fn remote_forget(app: AppHandle, id: String) {
    let remote = shared(&app);
    let mut inner = remote.inner.lock().unwrap();
    inner.devices.retain(|d| d.id != id);
    save_devices(&app, &inner.devices);
    drop(inner);
    // Wake the event streams so a removed phone's stream ends now.
    broadcast(&app, "devices", &Value::Null);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn right_code_and_secret_pair() {
        let now = Instant::now();
        let mut p = Pairing::new(now);
        let code = p.code.clone();
        assert_eq!(p.check(PairBy::Code(&format!(" {code} ")), now), Ok(()));
        let secret = p.secret.clone();
        assert_eq!(p.check(PairBy::Secret(&secret), now), Ok(()));
    }

    #[test]
    fn codes_expire() {
        let now = Instant::now();
        let mut p = Pairing::new(now);
        let code = p.code.clone();
        assert_eq!(p.check(PairBy::Code(&code), now + PAIR_TTL), Err(PairError::Expired));
    }

    fn wrong(code: &str) -> String {
        if code == "0000" { "0001".into() } else { "0000".into() }
    }

    #[test]
    fn wrong_codes_replace_the_code_then_stop_pairing() {
        let now = Instant::now();
        let mut p = Pairing::new(now);
        for round in 1..=MAX_ROUNDS {
            let (old_code, old_secret) = (p.code.clone(), p.secret.clone());
            for _ in 1..MAX_TRIES {
                assert_eq!(p.check(PairBy::Code(&wrong(&old_code)), now), Err(PairError::Wrong));
            }
            let last = p.check(PairBy::Code(&wrong(&old_code)), now);
            if round < MAX_ROUNDS {
                assert_eq!(last, Err(PairError::Replaced));
                assert_ne!(p.secret, old_secret);
                assert_eq!(p.tries, 0);
            } else {
                assert_eq!(last, Err(PairError::Locked));
            }
        }
    }

    #[test]
    fn codes_are_four_digits() {
        for _ in 0..200 {
            let c = random_code();
            assert_eq!(c.len(), 4);
            assert!(c.bytes().all(|b| b.is_ascii_digit()));
        }
    }

    #[test]
    fn tokens_are_hashed() {
        let token = random_hex(32);
        assert_eq!(token.len(), 64);
        let hash = hash_token(&token);
        assert_eq!(hash.len(), 64);
        assert_ne!(hash, token);
        assert_eq!(hash, hash_token(&token));
    }

    #[test]
    fn only_local_addresses() {
        for ip in ["127.0.0.1", "192.168.1.5", "10.0.0.2", "172.16.4.1", "169.254.1.1", "::1", "fe80::1", "fd00::5", "::ffff:192.168.1.5"] {
            assert!(is_local(ip.parse().unwrap()), "{ip} should be local");
        }
        for ip in ["8.8.8.8", "100.64.0.1", "2001:4860::8888", "::ffff:8.8.8.8"] {
            assert!(!is_local(ip.parse().unwrap()), "{ip} shouldn't be local");
        }
    }

    #[test]
    fn device_names() {
        assert_eq!(device_name("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)"), "iPhone");
        assert_eq!(device_name("Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari"), "Android phone");
        assert_eq!(device_name(""), "Browser");
    }
}
