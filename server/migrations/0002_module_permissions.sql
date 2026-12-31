-- 参禅町 Sanzencho · 模块权限与管理员审批（版本 2）
-- 受限模块使用 "module:<模块ID>" 权限；普通模块不写入权限表，所有人可用。

CREATE TABLE IF NOT EXISTS module_permissions (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  granted_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);

CREATE INDEX IF NOT EXISTS idx_module_permissions_permission
  ON module_permissions(permission, user_id);

CREATE TABLE IF NOT EXISTS module_access_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  module_id TEXT NOT NULL,
  permission TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'approved', 'rejected')),
  message TEXT NOT NULL DEFAULT '',
  review_note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_module_access_requests_user
  ON module_access_requests(user_id, module_id, created_at);

CREATE INDEX IF NOT EXISTS idx_module_access_requests_status
  ON module_access_requests(status, created_at);
