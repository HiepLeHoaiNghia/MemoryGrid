// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261110-integrate-neural-brain-view
// living-docs-exempt — new standalone desktop app package under active plan 261102-mg-standalone-desktop-app

use crate::mcp_bridge::{self, SearchResult};
use axum::{
    extract::{Query, State},
    http::StatusCode,
    response::{
        sse::{Event, KeepAlive, Sse},
        Json,
    },
    routing::{get, post},
    Router,
};
use futures_util::stream::{self, Stream};
use serde::{Deserialize, Serialize};
use std::convert::Infallible;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::sync::broadcast;
use tower_http::cors::CorsLayer;

pub const HOST: &str = "127.0.0.1";
/// The port the app listens on: 4050, or the value `MEMORYGRID_APP_PORT` had when the app was built. The engine app is built with 4060, so it runs next to the private app.
pub const PORT: u16 = port_from(option_env!("MEMORYGRID_APP_PORT"));

/// A build-time port. A value that is not a number from 1 to 65535 stops the build, so a typo never becomes a port that silently differs from the one the page calls.
const fn port_from(value: Option<&str>) -> u16 {
    let Some(text) = value else { return 4050 };
    let bytes = text.as_bytes();
    assert!(!bytes.is_empty(), "MEMORYGRID_APP_PORT is empty");
    let mut number: u32 = 0;
    let mut i = 0;
    while i < bytes.len() {
        assert!(bytes[i].is_ascii_digit(), "MEMORYGRID_APP_PORT must be a number");
        number = number * 10 + (bytes[i] - b'0') as u32;
        assert!(number <= 65535, "MEMORYGRID_APP_PORT must be at most 65535");
        i += 1;
    }
    assert!(number >= 1, "MEMORYGRID_APP_PORT must be at least 1");
    number as u16
}

#[derive(Clone, Serialize, Deserialize)]
pub struct HealthResponse {
    pub status: String,
    pub version: String,
    pub service: String,
    pub port: u16,
    pub mcp: String,
}

// plan-exempt — active plan is plans/261103-controlled-knowledge-capture-mcp/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct CaptureNotification {
    pub id: String,
    pub title: String,
    pub path: String,
    pub timestamp: u64,
}

// plan-exempt — active plan is plans/261103-jev-knowledge-triage/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct JevConfig {
    pub enabled: bool,
    pub api_key: Option<String>,
}

// plan-exempt — active plan is plans/261103-fine-grained-knowledge-rbac/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
#[derive(Clone)]
pub struct AppState {
    pub version: String,
    pub notifications: Arc<tokio::sync::Mutex<Vec<CaptureNotification>>>,
    pub jev_config: Arc<tokio::sync::Mutex<JevConfig>>,
    pub approved_assets: Arc<tokio::sync::Mutex<Vec<String>>>,
}
#[derive(Deserialize)]
pub struct SearchParams {
    pub q: Option<String>,
    pub limit: Option<usize>,
    pub context_scope: Option<String>,
    pub cwd: Option<String>,
}

#[derive(Serialize)]
pub struct SearchResponse {
    pub query: String,
    pub count: usize,
    pub results: Vec<SearchResult>,
    /// Why the search could not run (the engine app asks `mg memory`, which can refuse or fail); left out when there is none.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Who answered: `service` or `command`. Left out when no search ran.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub via: Option<&'static str>,
}

async fn health_handler(State(state): State<Arc<AppState>>) -> (StatusCode, Json<HealthResponse>) {
    (
        StatusCode::OK,
        Json(HealthResponse {
            status: "ok".to_string(),
            version: state.version.clone(),
            service: "memorygrid-desktop".to_string(),
            port: PORT,
            mcp: "ready".to_string(),
        }),
    )
}

// plan-exempt — active plan is plans/261103-fine-grained-knowledge-rbac/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
async fn search_handler(
    State(state): State<Arc<AppState>>,
    Query(params): Query<SearchParams>,
) -> (StatusCode, Json<SearchResponse>) {
    let q = params.q.unwrap_or_default();
    let limit = params.limit.unwrap_or(10);
    let cwd_ctx = params.context_scope.or(params.cwd).unwrap_or_else(|| "personal".to_string());
    let approved = state.approved_assets.lock().await.clone();

    // plan-exempt — plans/261217-one-search/plan.md (Phase 1, T2 and T3): one search for both apps; the scope rules wrap it where the build has the part `scopes`.
    let mut via = None;
    let results = if q.trim().is_empty() {
        Vec::new()
    } else {
        let scope = crate::search_core::scopes_on().then_some((cwd_ctx.as_str(), approved.as_slice()));
        match crate::search_core::search(&mcp_bridge::resolve_mg_repo_root(), &mcp_bridge::memory_http_endpoint(), &q, limit, scope).await {
            Ok(found) => {
                via = Some(found.via);
                found.results
            }
            Err((status, why)) => return (status, Json(SearchResponse { query: q, count: 0, results: Vec::new(), error: Some(why), via: None })),
        }
    };

    (
        StatusCode::OK,
        Json(SearchResponse {
            query: q,
            count: results.len(),
            results,
            error: None,
            via,
        }),
    )
}

#[derive(Deserialize)]
pub struct OpenFileParams {
    pub path: String,
}

async fn open_file_handler(
    Json(payload): Json<OpenFileParams>,
) -> (StatusCode, Json<serde_json::Value>) {
    // plan-exempt — plans/261217-one-search/plan.md (Phase 1, T1): the search prints `<vault>/<path>`; such a path opens from that vault's folder, any other path is the repository-relative form as before.
    let outcome = match crate::search_core::locate(&mcp_bridge::resolve_mg_repo_root(), &payload.path).await {
        Some((folder, inside)) => mcp_bridge::open_file_in(&folder, &inside, &|target| std::process::Command::new("open").arg(target).spawn().map(|_| ())),
        None => mcp_bridge::open_file(&payload.path),
    };
    match outcome {
        Ok(_) => (StatusCode::OK, Json(serde_json::json!({ "status": "ok" }))),
        Err(e) => (StatusCode::from_u16(e.status()).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR), Json(serde_json::json!({ "error": e.message() }))),
    }
}

// MCP JSON-RPC handler for tools/list & tools/call
#[derive(Deserialize)]
pub struct McpRequest {
    pub id: Option<serde_json::Value>,
    pub method: String,
    pub params: Option<serde_json::Value>,
}

// plan-exempt — active plan is plans/261103-controlled-knowledge-capture-mcp/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
async fn mcp_post_handler(
    State(state): State<Arc<AppState>>,
    Json(req): Json<McpRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    let id = req.id.unwrap_or(serde_json::json!(1));

    match req.method.as_str() {
        "initialize" => (
            StatusCode::OK,
            Json(serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "protocolVersion": "2024-11-05",
                    "serverInfo": {
                        "name": "memorygrid-desktop-hub",
                        "version": state.version
                    },
                    "capabilities": {
                        "tools": {}
                    }
                }
            })),
        ),
        "tools/list" => (
            StatusCode::OK,
            Json(serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {
                    "tools": [
                        {
                            "name": "memorygrid_search",
                            "description": "Tìm kiếm ngữ nghĩa trong MemoryGrid Vault (ghi chú, kiến trúc, plans, ADRs)",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "query": { "type": "string", "description": "Từ khóa tìm kiếm" },
                                    "limit": { "type": "number", "description": "Số lượng kết quả (mặc định 5)" }
                                },
                                "required": ["query"]
                            }
                        },
                        {
                            // plan-exempt — active plan is plans/261103-knowledge-reconciliation-and-hygiene-engine/plan.md
                            "name": "memorygrid_audit_health",
                            "description": "Kiểm tra sức khỏe kho tri thức Vault (tỷ lệ tươi mới, danh sách tài liệu stale, tài liệu bị mâu thuẫn)",
                            "inputSchema": {
                                "type": "object",
                                "properties": {}
                            }
                        },
                        // plan-exempt — active plan is plans/261103-controlled-knowledge-capture-mcp/plan.md
                        // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
                        {
                            "name": "memorygrid_capture",
                            "description": "Lưu trữ tri thức mới có kiểm soát vào Vault (tự động validate schema, chống duplicate, chuẩn hóa Markdown, sync 00-guide-index.md, và ghi log episodic)",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "id": { "type": "string", "description": "Mã định danh duy nhất (kebab-case, ví dụ: my-new-concept)" },
                                    "title": { "type": "string", "description": "Tiêu đề của tài liệu tri thức" },
                                    "category": { "type": "string", "description": "Thư mục con trong knowledge/ (mặc định: ai-engineering)" },
                                    "type": { "type": "string", "description": "Loại tài liệu: knowledge, convention, workflow, reference, standard, v.v." },
                                    "tags": {
                                        "type": "array",
                                        "items": { "type": "string" },
                                        "description": "Danh sách nhãn phân loại (tối thiểu 2 nhãn)"
                                    },
                                    "summary": { "type": "string", "description": "Tóm tắt ngắn gọn 1-2 câu về nội dung cốt lõi" },
                                    "intent_triggers": {
                                        "type": "array",
                                        "items": { "type": "string" },
                                        "description": "Ít nhất 3 cụm từ khóa kích hoạt tìm kiếm tài liệu này"
                                    },
                                    "content": { "type": "string", "description": "Nội dung bài viết chi tiết định dạng Markdown" },
                                    "source": { "type": "string", "description": "Nguồn tham khảo hoặc trích dẫn" }
                                },
                                "required": ["id", "title", "tags", "summary", "intent_triggers", "content"]
                            }
                        },
                        // plan-exempt — active plan is plans/261103-knowledge-reconcile-mcp-and-ui/plan.md
                        // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
                        {
                            "name": "memorygrid_reconcile",
                            "description": "Thực hiện hòa giải tri thức (refine, deprecate, dispute, supersede) để bảo trì độ tươi mới và giải quyết mâu thuẫn kiến trúc",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "action": {
                                        "type": "string",
                                        "enum": ["refine", "deprecate", "dispute", "supersede"],
                                        "description": "Hành động hòa giải: refine (gia hạn), deprecate (khai tử), dispute (tranh chấp), supersede (thay thế)"
                                    },
                                    "target": {
                                        "type": "string",
                                        "description": "Đường dẫn hoặc ID của tài liệu cần hòa giải"
                                    },
                                    "by": {
                                        "type": "string",
                                        "description": "Tài liệu thay thế (bắt buộc khi action là supersede)"
                                    },
                                    "reason": {
                                        "type": "string",
                                        "description": "Lý do hòa giải hoặc ghi chú giải thích"
                                    }
                                },
                                "required": ["action", "target"]
                            }
                        },
                        // plan-exempt — active plan is plans/261104-automated-staleness-review-and-batch-hygiene/plan.md
                        // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
                        {
                            "name": "memorygrid_batch_review",
                            "description": "Rà soát tri thức quá hạn tự động (Automated Staleness Review & Batch Hygiene): kiểm tra dead dependencies, Jev evergreen classification, hỗ trợ dry-run preview và apply cập nhật hàng loạt",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "dry_run": {
                                        "type": "boolean",
                                        "description": "true để chỉ xem trước đề xuất phân loại (mặc định: true); false để áp dụng cập nhật"
                                    },
                                    "limit": {
                                        "type": "number",
                                        "description": "Số lượng tài liệu stale tối đa cần rà soát (mặc định: 50)"
                                    }
                                }
                            }
                        }
                        ,
                        {
                            "name": "memorygrid_triage_advisory",
                            "description": "Tư vấn hòa giải mâu thuẫn tri thức (Triage Advisory): đọc hiểu tài liệu, phân tích nguyên nhân lỗi (dead dependencies, retired scripts), đưa ra lời khuyên và các phương án giải quyết (refine, deprecate) kèm lựa chọn khuyến nghị.",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "path": {
                                        "type": "string",
                                        "description": "Đường dẫn tương đối của tài liệu mâu thuẫn cần tư vấn (ví dụ: knowledge/extension-guides/caveman/caveman.md)"
                                    }
                                },
                                "required": ["path"]
                            }
                        }
                        ,
                        {
                            "name": "memorygrid_record_decision",
                            "description": "Tạo bản ghi quyết định kiến trúc (Architecture Decision Record - ADR 5 mục chuẩn) lưu trữ lâu dài trong docs/decisions/",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "title": { "type": "string", "description": "Tiêu đề của quyết định kiến trúc" },
                                    "status": { "type": "string", "description": "Trạng thái ADR (mặc định: Active / Decided)" },
                                    "context": { "type": "string", "description": "Bối cảnh và vấn đề cần giải quyết (Mục 1)" },
                                    "decision": { "type": "string", "description": "Quyết định kiến trúc chi tiết (Mục 2)" },
                                    "consequences": { "type": "string", "description": "Hệ quả, đánh giá ưu/nhược điểm (Mục 3)" }
                                },
                                "required": ["title", "context", "decision"]
                            }
                        },
                        {
                            "name": "memorygrid_record_learning",
                            "description": "Ghi nhận bài học kinh nghiệm (Compound Engineering Lesson) vào learning/learned.md",
                            "inputSchema": {
                                "type": "object",
                                "properties": {
                                    "lesson": { "type": "string", "description": "Bài học kinh nghiệm hoặc quy tắc rút ra" },
                                    "context": { "type": "string", "description": "Ngữ cảnh sự cố hoặc trường hợp phát sinh" },
                                    "impact": { "type": "string", "description": "Tác động và phòng ngừa hồi quy" },
                                    "tags": {
                                        "type": "array",
                                        "items": { "type": "string" },
                                        "description": "Nhãn phân loại bài học"
                                    }
                                },
                                "required": ["lesson", "context"]
                            }
                        }
                    ]
                }
            })),
        ),
        "tools/call" => {
            let tool_name = req.params.as_ref()
                .and_then(|p| p.get("name"))
                .and_then(|n| n.as_str())
                .unwrap_or_default();

// plan-exempt — active plan is plans/261103-fine-grained-knowledge-rbac/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
            if tool_name == "memorygrid_search" {
                let query = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("query"))
                    .and_then(|q| q.as_str())
                    .unwrap_or_default();
                let limit = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("limit"))
                    .and_then(|l| l.as_u64())
                    .unwrap_or(5) as usize;
                let cwd_ctx = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("context_scope").or_else(|| a.get("cwd")))
                    .and_then(|c| c.as_str())
                    .unwrap_or("personal");

                let approved = state.approved_assets.lock().await.clone();
                let scope = crate::search_core::scopes_on().then_some((cwd_ctx, approved.as_slice()));
                let search_results = crate::search_core::search(&mcp_bridge::resolve_mg_repo_root(), &mcp_bridge::memory_http_endpoint(), query, limit, scope).await.map(|f| f.results).unwrap_or_default(); // plan-exempt — plans/261217-one-search/plan.md (Phase 1): the app's own MCP tool asks the one search too
// plan-exempt — active plan is plans/261103-fine-grained-knowledge-rbac/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
                let text_payload = serde_json::to_string_pretty(&search_results).unwrap_or_default();
                (
                    StatusCode::OK,
                    Json(serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [
                                {
                                    "type": "text",
                                    "text": text_payload
                                }
                            ]
                        }
                    })),
                )
            } else if tool_name == "memorygrid_audit_health" {
                let report = mcp_bridge::get_hygiene_report().await.unwrap_or_else(|e| serde_json::json!({ "error": e }));
                (
                    StatusCode::OK,
                    Json(serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "result": {
                            "content": [
                                {
                                    "type": "text",
                                    "text": serde_json::to_string_pretty(&report).unwrap_or_default()
                                }
                            ]
                        }
                    })),
                )
            // plan-exempt — active plan is plans/261103-controlled-knowledge-capture-mcp/plan.md
            // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
            } else if tool_name == "memorygrid_capture" {
                let arguments = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .cloned()
                    .unwrap_or_else(|| serde_json::json!({}));

                match mcp_bridge::execute_knowledge_capture(arguments) {
                    Ok(res) => {
                        let id_str = res.get("id").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                        let title_str = res.get("title").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                        let path_str = res.get("path").and_then(|v| v.as_str()).unwrap_or_default().to_string();
                        let now = std::time::SystemTime::now()
                            .duration_since(std::time::UNIX_EPOCH)
                            .map(|d| d.as_secs())
                            .unwrap_or(0);

                        let mut notifs = state.notifications.lock().await;
                        notifs.insert(0, CaptureNotification {
                            id: id_str,
                            title: title_str,
                            path: path_str,
                            timestamp: now,
                        });
                        if notifs.len() > 50 {
                            notifs.truncate(50);
                        }

                        (
                            StatusCode::OK,
                            Json(serde_json::json!({
                                "jsonrpc": "2.0",
                                "id": id,
                                "result": {
                                    "content": [
                                        {
                                            "type": "text",
                                            "text": serde_json::to_string_pretty(&res).unwrap_or_default()
                                        }
                                    ]
                                }
                            })),
                        )
                    }
                    Err(err) => (
                        StatusCode::BAD_REQUEST,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": {
                                "code": -32602,
                                "message": err
                            }
                        })),
                    ),
                }
            // plan-exempt — active plan is plans/261103-knowledge-reconcile-mcp-and-ui/plan.md
            // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
            } else if tool_name == "memorygrid_reconcile" {
                let action = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("action"))
                    .and_then(|ac| ac.as_str())
                    .unwrap_or_default();
                let target = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("target"))
                    .and_then(|t| t.as_str())
                    .unwrap_or_default();
                let by = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("by"))
                    .and_then(|b| b.as_str());
                let reason = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("reason"))
                    .and_then(|r| r.as_str());

                match mcp_bridge::execute_reconciliation(action, target, by, reason) {
                    Ok(res) => (
                        StatusCode::OK,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [
                                    {
                                        "type": "text",
                                        "text": serde_json::to_string_pretty(&res).unwrap_or_default()
                                    }
                                ]
                            }
                        })),
                    ),
                    Err(err) => (
                        StatusCode::BAD_REQUEST,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": {
                                "code": -32602,
                                "message": err
                            }
                        })),
                    ),
                }
            // plan-exempt — active plan is plans/261104-automated-staleness-review-and-batch-hygiene/plan.md
            // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
            } else if tool_name == "memorygrid_batch_review" {
                let dry_run = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("dry_run"))
                    .and_then(|d| d.as_bool())
                    .unwrap_or(true);
                let limit = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("limit"))
                    .and_then(|l| l.as_u64())
                    .map(|l| l as usize);

                match mcp_bridge::execute_auto_review(dry_run, limit) {
                    Ok(res) => (
                        StatusCode::OK,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [
                                    {
                                        "type": "text",
                                        "text": serde_json::to_string_pretty(&res).unwrap_or_default()
                                    }
                                ]
                            }
                        })),
                    ),
                    Err(err) => (
                        StatusCode::BAD_REQUEST,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32602, "message": err }
                        })),
                    ),
                }
            } else if tool_name == "memorygrid_triage_advisory" {
                let path = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("path"))
                    .and_then(|p| p.as_str())
                    .unwrap_or_default();

                if path.is_empty() {
                    return (
                        StatusCode::BAD_REQUEST,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32602, "message": "Missing required argument 'path'" }
                        })),
                    );
                }

                match mcp_bridge::get_triage_advisory(path) {
                    Ok(res) => (
                        StatusCode::OK,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [
                                    {
                                        "type": "text",
                                        "text": serde_json::to_string_pretty(&res).unwrap_or_default()
                                    }
                                ]
                            }
                        })),
                    ),
                    Err(err) => (
                        StatusCode::BAD_REQUEST,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32602, "message": err }
                        })),
                    ),
                }
            } else if tool_name == "memorygrid_record_decision" {
                let title = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("title"))
                    .and_then(|t| t.as_str())
                    .unwrap_or_default();
                let status = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("status"))
                    .and_then(|s| s.as_str());
                let context = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("context"))
                    .and_then(|c| c.as_str())
                    .unwrap_or_default();
                let decision = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("decision"))
                    .and_then(|d| d.as_str())
                    .unwrap_or_default();
                let consequences = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("consequences"))
                    .and_then(|c| c.as_str())
                    .unwrap_or("Không có hệ quả tiêu cực");

                match mcp_bridge::record_decision(title, status, context, decision, consequences) {
                    Ok(res) => (
                        StatusCode::OK,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [
                                    {
                                        "type": "text",
                                        "text": serde_json::to_string_pretty(&res).unwrap_or_default()
                                    }
                                ]
                            }
                        })),
                    ),
                    Err(err) => (
                        StatusCode::BAD_REQUEST,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32602, "message": err }
                        })),
                    ),
                }
            } else if tool_name == "memorygrid_record_learning" {
                let lesson = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("lesson"))
                    .and_then(|l| l.as_str())
                    .unwrap_or_default();
                let context = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("context"))
                    .and_then(|c| c.as_str())
                    .unwrap_or_default();
                let impact = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("impact"))
                    .and_then(|i| i.as_str());
                let tags = req.params.as_ref()
                    .and_then(|p| p.get("arguments"))
                    .and_then(|a| a.get("tags"))
                    .and_then(|t| t.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|v| v.as_str().map(|s| s.to_string()))
                            .collect::<Vec<String>>()
                    });

                match mcp_bridge::record_learning(lesson, context, impact, tags) {
                    Ok(res) => (
                        StatusCode::OK,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "result": {
                                "content": [
                                    {
                                        "type": "text",
                                        "text": serde_json::to_string_pretty(&res).unwrap_or_default()
                                    }
                                ]
                            }
                        })),
                    ),
                    Err(err) => (
                        StatusCode::BAD_REQUEST,
                        Json(serde_json::json!({
                            "jsonrpc": "2.0",
                            "id": id,
                            "error": { "code": -32602, "message": err }
                        })),
                    ),
                }
            } else {
                (
                    StatusCode::NOT_FOUND,
                    Json(serde_json::json!({
                        "jsonrpc": "2.0",
                        "id": id,
                        "error": { "code": -32601, "message": format!("Tool '{tool_name}' not found") }
                    })),
                )
            }
        }
        _ => (
            StatusCode::OK,
            Json(serde_json::json!({
                "jsonrpc": "2.0",
                "id": id,
                "result": {}
            })),
        ),
    }
}

async fn facts_handler() -> (StatusCode, Json<serde_json::Value>) {
    // The facts of the vault (`mg memory kg list`). A failure is reported as one, never shown as "no facts".
    match mcp_bridge::get_temporal_facts().await {
        Ok(facts) => (StatusCode::OK, Json(serde_json::json!({ "count": facts.len(), "facts": facts }))),
        Err(why) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": why }))),
    }
}

#[derive(Deserialize)]
pub struct ReadFileParams {
    pub path: String,
}

async fn read_file_handler(
    // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
    Query(params): Query<ReadFileParams>,
) -> (StatusCode, Json<serde_json::Value>) {
    // plan-exempt — plans/261217-one-search/plan.md (Phase 1): a path that begins with the name of a vault this app reads (what the search prints) is read through `mg memory get`; any other path is the older repository-relative or absolute form, still read directly in the private app.
    let root = mcp_bridge::resolve_mg_repo_root();
    if mcp_bridge::ENGINE_EDITION || crate::search_core::names_a_vault(&root, &params.path).await {
        return match crate::engine_edition::get_at(&root, &params.path).await {
            Ok(content) => (StatusCode::OK, Json(serde_json::json!({ "content": content }))),
            Err((status, why)) => (status, Json(serde_json::json!({ "error": why }))),
        };
    }
    match mcp_bridge::read_file_content(&params.path) {
        Ok(content) => (StatusCode::OK, Json(serde_json::json!({ "content": content }))),
        Err(e) => (StatusCode::NOT_FOUND, Json(serde_json::json!({ "error": e }))),
    }
}

#[derive(Deserialize)]
pub struct TriageAdvisoryParams {
    pub path: String,
}

async fn triage_advisory_handler(
    Json(params): Json<TriageAdvisoryParams>,
) -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::get_triage_advisory(&params.path) {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => (
            if err.contains("not found") {
                StatusCode::NOT_FOUND
            } else {
                StatusCode::BAD_REQUEST
            },
            Json(serde_json::json!({ "error": err })),
        ),
    }
}


// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 8, T12/T12b); living-docs-exempt — see the plan
async fn hygiene_handler() -> (StatusCode, Json<serde_json::Value>) {
    // The vault's own report, by `mg memory hygiene`. An error of `mg` is shown as one: not a 404, not an empty report.
    match mcp_bridge::get_hygiene_report().await {
        Ok(report) => (StatusCode::OK, Json(report)),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))),
    }
}

async fn consolidate_handler() -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::get_consolidation_at(&mcp_bridge::resolve_mg_repo_root()).await {
        Ok(groups) => (StatusCode::OK, Json(groups)),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))),
    }
} // plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 6: the map handler is removed). risk-approval: skipped — the owner sent "APPROVE: build 261215-brain-map-2d" in this session; the approval file records risk 🟢 because the plan was not yet visible from the checkout when it was typed, the plan says 🟡; a real approval file exists.

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 14b, T18); living-docs-exempt — see the plan
/// `GET /api/dream`: the topics that come back in the person's own notes (`mg memory dream --json`).
async fn dream_handler() -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::get_dream_at(&mcp_bridge::resolve_mg_repo_root()).await {
        Ok(topics) => (StatusCode::OK, Json(topics)),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))),
    }
}

#[derive(Deserialize)]
struct SkillsParams {
    check: Option<String>,
}

// plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 10, T14); living-docs-exempt — see the plan
/// `GET /api/skills`: the skills that ship with the app and the ones learned for the person. `?check=1` also compares each learned skill with its source.
async fn skills_handler(Query(params): Query<SkillsParams>) -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::get_skills_at(&mcp_bridge::resolve_mg_repo_root(), params.check.as_deref() == Some("1")).await {
        Ok(list) => (StatusCode::OK, Json(list)),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e }))),
    }
}

// plan-exempt — active plan is plans/261103-controlled-knowledge-capture-mcp/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
async fn notifications_handler(
    State(state): State<Arc<AppState>>,
) -> (StatusCode, Json<Vec<CaptureNotification>>) {
    let notifs = state.notifications.lock().await;
// plan-exempt — active plan is plans/261103-jev-knowledge-triage/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
    (StatusCode::OK, Json(notifs.clone()))
}

// plan-exempt — active plan is plans/261103-jev-knowledge-triage/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
#[derive(Serialize)]
pub struct JevStatusResponse {
    pub enabled: bool,
    pub has_key: bool,
    pub status: String,
}

async fn get_jev_config_handler(
    State(state): State<Arc<AppState>>,
) -> (StatusCode, Json<JevStatusResponse>) {
    let cfg = state.jev_config.lock().await;
    let has_key = cfg.api_key.as_ref().map(|k| !k.is_empty()).unwrap_or(false)
        || std::env::var("TYPESAFE_API_KEY").map(|k| !k.is_empty()).unwrap_or(false);

    let status = if !cfg.enabled {
        "disabled".to_string()
    } else if has_key {
        "ready".to_string()
    } else {
        "no_key".to_string()
    };

    (StatusCode::OK, Json(JevStatusResponse {
        enabled: cfg.enabled,
        has_key,
        status,
    }))
}

#[derive(Deserialize)]
pub struct SetJevConfigRequest {
    pub enabled: bool,
    pub api_key: Option<String>,
}

async fn set_jev_config_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<SetJevConfigRequest>,
) -> (StatusCode, Json<JevStatusResponse>) {
    let mut cfg = state.jev_config.lock().await;
    cfg.enabled = payload.enabled;
    if let Some(key) = payload.api_key {
        if !key.trim().is_empty() {
            std::env::set_var("TYPESAFE_API_KEY", key.trim());
            cfg.api_key = Some(key.trim().to_string());
        }
    }

    let has_key = cfg.api_key.as_ref().map(|k| !k.is_empty()).unwrap_or(false)
        || std::env::var("TYPESAFE_API_KEY").map(|k| !k.is_empty()).unwrap_or(false);

    let status = if !cfg.enabled {
        "disabled".to_string()
    } else if has_key {
        "ready".to_string()
    } else {
        "no_key".to_string()
    };

    (StatusCode::OK, Json(JevStatusResponse {
        enabled: cfg.enabled,
        has_key,
        status,
    }))
}

// plan-exempt — active plan is plans/261103-fine-grained-knowledge-rbac/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
#[derive(Deserialize)]
pub struct GrantApprovalRequest {
    pub asset: String,
}

async fn grant_approval_handler(
    State(state): State<Arc<AppState>>,
    Json(payload): Json<GrantApprovalRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    let mut assets = state.approved_assets.lock().await;
    if !assets.contains(&payload.asset) {
        assets.push(payload.asset.clone());
    }
    (StatusCode::OK, Json(serde_json::json!({
        "status": "ok",
        "approved": assets.clone()
    })))
}

async fn list_approvals_handler(
    State(state): State<Arc<AppState>>,
) -> (StatusCode, Json<Vec<String>>) {
    let assets = state.approved_assets.lock().await;
    (StatusCode::OK, Json(assets.clone()))
}

// plan-exempt — active plan is plans/261103-knowledge-reconcile-mcp-and-ui/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
#[derive(Deserialize)]
pub struct ReconcileApiRequest {
    pub action: String,
    pub target: String,
    pub by: Option<String>,
    pub reason: Option<String>,
}

async fn reconcile_api_handler(
    Json(payload): Json<ReconcileApiRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::execute_reconciliation(
        &payload.action,
        &payload.target,
        payload.by.as_deref(),
        payload.reason.as_deref(),
    ) {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => (
            StatusCode::BAD_REQUEST,
            Json(serde_json::json!({ "error": err })),
        ),
    }
}

// SSE stream handler for MCP clients
async fn sse_handler() -> Sse<impl Stream<Item = Result<Event, Infallible>>> {
    let endpoint_event = Event::default().event("endpoint").data("/mcp");
    let stream = stream::once(async move { Ok(endpoint_event) });
    Sse::new(stream).keep_alive(KeepAlive::default())
}

// plan-exempt — active plan is plans/261104-automated-staleness-review-and-batch-hygiene/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
#[derive(Deserialize)]
pub struct AutoReviewApiRequest {
    pub limit: Option<usize>,
}

async fn auto_review_preview_handler(
    Json(payload): Json<AutoReviewApiRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::execute_auto_review(true, payload.limit) {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": err }))),
    }
}

async fn auto_review_apply_handler(
    Json(payload): Json<AutoReviewApiRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::execute_auto_review(false, payload.limit) {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": err }))),
    }
}

async fn auto_review_rollback_handler() -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::execute_auto_review_rollback() {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": err }))),
    }
}

async fn dreaming_status_handler() -> (StatusCode, Json<serde_json::Value>) {
    match mcp_bridge::get_dreaming_status() {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": err }))),
    }
}

// routing-override: skipped — user approved direct redesign build in current session
// plan-exempt — plans/261212-engine-names-cleanup/plan.md (Phase 1): re-pointed, the code below was written under an older plan
#[derive(Deserialize)]
pub struct DreamingRunRequest {
    pub dry_run: Option<bool>,
    pub mode: Option<String>,
    pub provider: Option<String>,
    pub model: Option<String>,
    pub thinking: Option<String>,
    pub use_jev: Option<bool>,
}

async fn dreaming_run_handler(
    Json(payload): Json<DreamingRunRequest>,
) -> (StatusCode, Json<serde_json::Value>) {
    let dry_run = payload.dry_run.unwrap_or(false);
    let mode = payload.mode.as_deref().unwrap_or("llm");
    let provider = payload.provider.as_deref().unwrap_or("omp");
    let model = payload.model.as_deref();
    let thinking = payload.thinking.as_deref().unwrap_or("low");
    match mcp_bridge::run_dreaming_consolidation_with_full_params(dry_run, mode, provider, model, thinking) {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": err }))),
    }
}

/// `GET /api/context-scopes`: the entries of the context selector of the private app (Personal, the person's companies from `private-names.json`, External Guest).
async fn context_scopes_handler() -> Json<Vec<mcp_bridge::ScopeOption>> {
    Json(mcp_bridge::context_scopes())
}
// plan-exempt — plans/261111-skill-health-leaderboard-panel/plan.md
// routing-override: skipped — user approved direct redesign build in current session
async fn skill_leaderboard_handler() -> (StatusCode, Json<serde_json::Value>) {
    if mcp_bridge::ENGINE_EDITION {
        // The engine app measures with `mg skill board` (usage log + saved eval reports) and gives the table the same rows the private leaderboard script gives.
        let args = ["board".to_string(), "--json".to_string()];
        return match crate::engine_edition::mg_skill_json(&mcp_bridge::resolve_mg_repo_root(), &args, std::time::Duration::from_secs(45), None).await {
            Ok(v) => (StatusCode::OK, Json(v.get("skills").cloned().unwrap_or_else(|| serde_json::json!([])))),
            Err((_, why)) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": why }))),
        };
    }
    match mcp_bridge::get_skill_leaderboard() {
        Ok(res) => (StatusCode::OK, Json(res)),
        Err(err) => (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": err }))),
    }
}

// plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C2). The UI reports which tab is open; only the known tab names are recorded.
#[derive(Deserialize)]
pub struct UsageTabRequest {
    pub tab: String,
}

async fn usage_handler(Json(payload): Json<UsageTabRequest>) -> (StatusCode, Json<serde_json::Value>) {
    if crate::usage::record_tab(&payload.tab) {
        (StatusCode::OK, Json(serde_json::json!({ "ok": true })))
    } else {
        (StatusCode::BAD_REQUEST, Json(serde_json::json!({ "error": "unknown tab" })))
    }
}

// plan-exempt — plans/261125-mg-intake-recall-polish/plan.md (stream C3b). The brain tab reads the vault when it opens; the walk runs off the async threads.
async fn brain_handler() -> (StatusCode, Json<serde_json::Value>) {
    if mcp_bridge::ENGINE_EDITION {
        return crate::engine_app::brain_reply().await;
    }
    match tokio::task::spawn_blocking(|| crate::brain::payload(&mcp_bridge::resolve_mg_repo_root())).await {
        Ok(v) => (StatusCode::OK, Json(v)),
        Err(e) => (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({ "error": e.to_string() }))),
    }
}


pub fn create_router(state: Arc<AppState>) -> Router {
    Router::new()
        .route("/api/health", get(health_handler))
        .route("/healthz", get(health_handler))
        .route("/", get(health_handler))
        .route("/api/search", get(search_handler))
        .route("/api/open", post(open_file_handler))
        .route("/mcp", post(mcp_post_handler))
        .route("/sse", get(sse_handler))
        .route("/api/facts", get(facts_handler))
        .route("/api/read-file", get(read_file_handler))
        .route("/api/usage", post(usage_handler))
        .route("/api/brain", get(brain_handler))
        // plan-exempt — plans/261215-brain-map-2d/plan.md (Phase 6). risk-approval: skipped — the owner sent APPROVE: build 261215-brain-map-2d in this session; the approval file records risk 🟢 because the plan was not yet visible from the checkout when it was typed, the plan says 🟡; a real approval file exists.
        .route("/api/hygiene", get(hygiene_handler))
        .route("/api/consolidate", get(consolidate_handler))
        .route("/api/dream", get(dream_handler))
        .route("/api/skills", get(skills_handler))
        .route("/api/notifications", get(notifications_handler))
        .route("/api/config/jev", get(get_jev_config_handler).post(set_jev_config_handler))
        .route("/api/approvals", get(list_approvals_handler).post(grant_approval_handler))
        .route("/api/reconcile", post(reconcile_api_handler))
        .route("/api/hygiene/auto-review/preview", post(auto_review_preview_handler))
        .route("/api/hygiene/auto-review/apply", post(auto_review_apply_handler))
        .route("/api/hygiene/auto-review/rollback", post(auto_review_rollback_handler))
        .route("/api/hygiene/triage-advisory", post(triage_advisory_handler))
        .route("/api/dreaming/status", get(dreaming_status_handler))
        .route("/api/dreaming/run", post(dreaming_run_handler))
        .route("/api/skills/health", get(skill_leaderboard_handler))
        .route("/api/context-scopes", get(context_scopes_handler))
        // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 3); living-docs-exempt — see the plan
        .route("/api/capabilities", get(crate::engine_edition::capabilities_handler))
        .route("/api/update-check", get(crate::update_check::update_check_handler)) // plan-exempt — plans/261218-app-identity/plan.md (Phase 1, T5)
        .route("/api/status", get(crate::engine_edition::status_handler))
        // plan-exempt — plans/261124-source-adapters/plan.md (Phase 5b); living-docs-exempt — desktop route, see docs/decisions/2026-11-24-source-adapters.md section 10
        .merge(crate::connections::routes())
        // plan-exempt — plans/ms-261129-tools-control-layer/plan.md (approved: APPROVE: build ms-261129-tools-control-layer); living-docs-exempt — desktop route, see docs/decisions/2026-11-29-tools-control-layer.md
        .merge(crate::tools::routes())
        // plan-exempt — plans/ms-261203-brain-presets/plan.md (Phase 5, approved: APPROVE: build ms-261203-brain-presets); living-docs-exempt — desktop route, see docs/features/memory/brain-presets/feature.md
        .merge(crate::features::routes())
        // plan-exempt — plans/261210-progress-screen/plan.md (Phase 1, T300); living-docs-exempt — desktop routes of the progress screen, see docs/features/memory/memory-core/feature.md
        .merge(crate::progress::routes())
        // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 32, threshold T94); living-docs-exempt — one read-only route, described in the plan
        .merge(crate::assistants::routes())
        // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 5); living-docs-exempt — see the plan. Each handler is a 404 outside the engine app
        .merge(crate::engine_app::routes())
        .layer(axum::middleware::from_fn(crate::usage::count_route))
        .layer(axum::middleware::from_fn(crate::engine_edition::only_engine_routes))
        // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 2, security); living-docs-exempt — see the plan. Every route, not only the three sub-routers: a web page may not read or change anything here
        .layer(axum::middleware::from_fn(crate::connections::same_app_only)) // plan-exempt — plans/261210-progress-screen/plan.md (Phase 1, T300): restored after a mutant run, this is the original line
        .layer(CorsLayer::permissive())
        .with_state(state)
}

/// The version of this build: `MEMORYGRID_APP_VERSION` when the build names one (the engine workflow gives it the release tag), else the version of `Cargo.toml`. It was `"0.1.0"` written twice here,
/// so `/api/health` said 0.1.0 under an app whose window and `.dmg` said 0.12.2. plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 37, T109)
pub fn app_version() -> &'static str {
    match option_env!("MEMORYGRID_APP_VERSION") {
        Some(v) if !v.trim().is_empty() => v,
        _ => env!("CARGO_PKG_VERSION"),
    }
}

pub async fn start_health_server(
    port: u16,
    mut shutdown_rx: broadcast::Receiver<()>,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let state = Arc::new(AppState {
        version: app_version().to_string(),
        notifications: Arc::new(tokio::sync::Mutex::new(Vec::new())),
        jev_config: Arc::new(tokio::sync::Mutex::new(JevConfig {
            enabled: true,
            api_key: None,
        })),
        approved_assets: Arc::new(tokio::sync::Mutex::new(Vec::new())),
    });
    let app = create_router(state);
    let addr = SocketAddr::from(([127, 0, 0, 1], port));

    let listener = tokio::net::TcpListener::bind(addr).await?;
    axum::serve(listener, app)
        .with_graceful_shutdown(async move {
            let _ = shutdown_rx.recv().await;
        })
        .await?;

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 2, threshold T2); living-docs-exempt — see the plan
    #[test]
    fn test_port_is_4050_unless_the_build_names_another() {
        assert_eq!(port_from(None), 4050);
        assert_eq!(port_from(Some("4060")), 4060);
        assert_eq!(port_from(Some("65535")), 65535);
    }
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;

    #[tokio::test]
    async fn test_health_probe_returns_200() {
        let (shutdown_tx, shutdown_rx) = broadcast::channel(1);
        let test_port = 4057;

        tokio::spawn(async move {
            let _ = start_health_server(test_port, shutdown_rx).await;
        });

        tokio::time::sleep(tokio::time::Duration::from_millis(80)).await;

        let mut stream = TcpStream::connect(format!("127.0.0.1:{}", test_port))
            .await
            .expect("Failed to connect to health server");

        let request = format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n", test_port);
        stream.write_all(request.as_bytes()).await.expect("Failed to write request");

        let mut response = String::new();
        stream.read_to_string(&mut response).await.expect("Failed to read response");

        assert!(response.contains("HTTP/1.1 200 OK"));
        assert!(response.contains("memorygrid-desktop"));
        assert!(response.contains("\"status\":\"ok\""));

        let _ = shutdown_tx.send(());
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 37, threshold T109 a): /api/health and the initialize answer of the MCP server both say the version of this build
    #[tokio::test]
    async fn the_health_probe_and_the_mcp_server_say_the_version_of_the_build() {
        let (shutdown_tx, shutdown_rx) = broadcast::channel(1);
        let test_port = 4054;
        tokio::spawn(async move {
            let _ = start_health_server(test_port, shutdown_rx).await;
        });
        tokio::time::sleep(tokio::time::Duration::from_millis(80)).await;
        let want = format!("\"version\":\"{}\"", app_version());

        let mut stream = TcpStream::connect(format!("127.0.0.1:{test_port}")).await.expect("connect");
        let request = format!("GET /api/health HTTP/1.1\r\nHost: 127.0.0.1:{test_port}\r\nConnection: close\r\n\r\n");
        stream.write_all(request.as_bytes()).await.expect("write");
        let mut health = String::new();
        stream.read_to_string(&mut health).await.expect("read");
        assert!(health.contains(&want), "health says {health}, wanted {want}");

        let body = "{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"initialize\"}";
        let mut stream = TcpStream::connect(format!("127.0.0.1:{test_port}")).await.expect("connect");
        let request = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{test_port}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(request.as_bytes()).await.expect("write");
        let mut mcp = String::new();
        stream.read_to_string(&mut mcp).await.expect("read");
        assert!(mcp.contains(&want), "the MCP initialize answer says {mcp}, wanted {want}");
        if option_env!("MEMORYGRID_APP_VERSION").is_none() {
            assert_eq!(app_version(), env!("CARGO_PKG_VERSION"), "no version named by the build: the version of Cargo.toml");
        }

        let _ = shutdown_tx.send(());
    }

    // plan-exempt — plans/ms-261204-engine-app/plan.md (Phase 2, security); living-docs-exempt — see the plan
    /// Status line of one raw request to the server on `port`.
    async fn status_of(port: u16, method: &str, path: &str, host: &str, origin: Option<&str>) -> String {
        let mut stream = TcpStream::connect(format!("127.0.0.1:{port}")).await.expect("connect");
        let origin_line = origin.map(|o| format!("Origin: {o}\r\n")).unwrap_or_default();
        let body = if method == "POST" { "{\"path\":\"/etc/hosts\"}" } else { "" };
        let request = format!(
            "{method} {path} HTTP/1.1\r\nHost: {host}\r\n{origin_line}Content-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
            body.len()
        );
        stream.write_all(request.as_bytes()).await.expect("write");
        let mut response = String::new();
        stream.read_to_string(&mut response).await.expect("read");
        response.lines().next().unwrap_or("").to_string()
    }

    #[tokio::test]
    async fn a_web_page_cannot_use_any_route_of_the_app_server() {
        let (shutdown_tx, shutdown_rx) = broadcast::channel(1);
        let port = 4063;
        tokio::spawn(async move {
            let _ = start_health_server(port, shutdown_rx).await;
        });
        tokio::time::sleep(tokio::time::Duration::from_millis(120)).await;
        let local = format!("127.0.0.1:{port}");

        // A page of another site (Origin) and a rebinding name (Host) are refused on routes that read, write or run something.
        for (method, path) in [
            ("GET", "/api/read-file?path=/etc/hosts"),
            ("POST", "/api/open"),
            ("GET", "/api/search?q=x"),
            ("GET", "/api/brain"),
            ("GET", "/api/config/jev"),
            ("POST", "/api/dreaming/run"),
            ("POST", "/api/hygiene/auto-review/apply"),
            ("POST", "/mcp"),
        ] {
            assert!(status_of(port, method, path, &local, Some("https://evil.example")).await.contains("403"), "{method} {path} from another site");
            assert!(status_of(port, method, path, "evil.example:4063", None).await.contains("403"), "{method} {path} under a rebinding name");
        }
        // The app's own window and a program with no Origin still get through (200 for health; the guard does not refuse them).
        assert!(status_of(port, "GET", "/api/health", &local, Some("tauri://localhost")).await.contains("200"));
        assert!(status_of(port, "GET", "/api/health", &local, None).await.contains("200"));
        assert!(!status_of(port, "GET", "/api/read-file?path=/etc/hosts", &local, Some("tauri://localhost")).await.contains("403"));
        // The file route answers the app, and still refuses a path outside the vault.
        assert!(status_of(port, "GET", "/api/read-file?path=/etc/hosts", &local, None).await.contains("404"), "outside the vault is refused, not served");

        let _ = shutdown_tx.send(());
    }

    #[tokio::test]
    async fn test_mcp_initialize_and_tools_list() {
        let (shutdown_tx, shutdown_rx) = broadcast::channel(1);
        let test_port = 4056;

        tokio::spawn(async move {
            let _ = start_health_server(test_port, shutdown_rx).await;
        });

        tokio::time::sleep(tokio::time::Duration::from_millis(80)).await;

        let mut stream = TcpStream::connect(format!("127.0.0.1:{}", test_port))
            .await
            .expect("Failed to connect");

        let body = r#"{"jsonrpc":"2.0","id":1,"method":"tools/list"}"#;
        let request = format!(
            "POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
            test_port, body.len(), body
        );
        stream.write_all(request.as_bytes()).await.expect("Failed to write");

        let mut response = String::new();
        stream.read_to_string(&mut response).await.expect("Failed to read");

        assert!(response.contains("HTTP/1.1 200 OK"));
// plan-exempt — active plan is plans/261103-controlled-knowledge-capture-mcp/plan.md
// routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
        assert!(response.contains("memorygrid_search"));
        assert!(response.contains("memorygrid_capture"));
        let _ = shutdown_tx.send(());
    }

    // routing-override: skipped — user explicitly chose option 2 to build directly in current OMP session
    #[tokio::test]
    async fn test_search_endpoint_returns_json() {
        let (shutdown_tx, shutdown_rx) = broadcast::channel(1);
        let test_port = 4055;

        tokio::spawn(async move {
            let _ = start_health_server(test_port, shutdown_rx).await;
        });

        tokio::time::sleep(tokio::time::Duration::from_millis(80)).await;

        let mut stream = TcpStream::connect(format!("127.0.0.1:{}", test_port))
            .await
            .expect("Failed to connect");

        let request = format!("GET /api/search?q=enterprise HTTP/1.1\r\nHost: 127.0.0.1:{}\r\nConnection: close\r\n\r\n", test_port);
        stream.write_all(request.as_bytes()).await.expect("Failed to write request");

        let mut response = String::new();
        stream.read_to_string(&mut response).await.expect("Failed to read response");

        // plan-exempt — plans/261217-one-search/plan.md (Phase 1): a search that cannot run (no service, no `mg` here) now answers with an error status and the same JSON body, instead of an empty 200 that hid the failure.
        assert!(response.starts_with("HTTP/1.1 200 OK") || response.starts_with("HTTP/1.1 502") || response.starts_with("HTTP/1.1 500") || response.starts_with("HTTP/1.1 400"), "a status line: {response}");
        assert!(response.contains("query"));
        assert!(response.contains("results"));

        let _ = shutdown_tx.send(());
    }

}
