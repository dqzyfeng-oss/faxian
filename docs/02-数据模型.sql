-- 发现 · 正式版数据模型（MySQL 8 / utf8mb4）
-- Demo 用 data/state.json，上线按此建表

CREATE TABLE users (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  nickname      VARCHAR(64)  NOT NULL,
  avatar        VARCHAR(255),
  phone         VARCHAR(32)  UNIQUE,
  role_flags    TINYINT      NOT NULL DEFAULT 0,   -- bit0 可发单 bit1 可接单
  status        TINYINT      NOT NULL DEFAULT 0,   -- 0 正常 1 冻结
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- 实名：接单、发单、收款三处必须一致
CREATE TABLE identities (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id       BIGINT NOT NULL,
  real_name     VARCHAR(64)  NOT NULL,
  id_no_hash    CHAR(64)     NOT NULL,             -- 只存哈希
  id_no_mask    VARCHAR(32)  NOT NULL,
  liveness_at   DATETIME,                          -- 活体通过时间
  review_state  TINYINT      NOT NULL DEFAULT 0,   -- 0 待审 1 通过 2 驳回
  reviewed_by   BIGINT,
  created_at    DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_user (user_id)
);

CREATE TABLE task_templates (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  name          VARCHAR(64)  NOT NULL,             -- 现场查看 / 商品细节 / 流程演示
  shots_json    JSON         NOT NULL,             -- 分镜：必拍内容、时长上限
  active        TINYINT      NOT NULL DEFAULT 1
);

CREATE TABLE tasks (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  buyer_id      BIGINT NOT NULL,
  taker_id      BIGINT,
  template_id   BIGINT,
  title         VARCHAR(120) NOT NULL,
  description   TEXT,
  city          VARCHAR(64),
  address_hint  VARCHAR(255),
  price_cents   INT NOT NULL,
  minutes       SMALLINT NOT NULL DEFAULT 15,
  status        ENUM('draft','paid','published','claimed','live','delivered','confirmed','settled','cancelled','disputed') NOT NULL DEFAULT 'draft',
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  claimed_at    DATETIME, live_at DATETIME, delivered_at DATETIME, settled_at DATETIME,
  KEY idx_hall (status, city, created_at),
  KEY idx_buyer (buyer_id), KEY idx_taker (taker_id)
);

CREATE TABLE calls (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  task_id       BIGINT NOT NULL,
  room_id       VARCHAR(64) NOT NULL,
  started_at    DATETIME, ended_at DATETIME,
  duration_s    INT,
  end_reason    VARCHAR(32),
  KEY idx_task (task_id)
);

CREATE TABLE videos (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  task_id       BIGINT NOT NULL,
  call_id       BIGINT,
  uploader_id   BIGINT NOT NULL,
  oss_key       VARCHAR(255) NOT NULL,
  mime          VARCHAR(64),
  size_bytes    BIGINT,
  duration_s    INT,
  watermark_id  VARCHAR(32) NOT NULL,              -- 可追溯水印编号
  review_state  TINYINT NOT NULL DEFAULT 0,        -- 0 审核中 1 通过 2 驳回
  review_task_id VARCHAR(64),                      -- mediaCheckAsync 返回的 task_id
  retention_expires_at DATETIME NOT NULL,
  deleted       TINYINT NOT NULL DEFAULT 0,        -- 只删对象，保留记录
  deleted_at    DATETIME,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_task (task_id), KEY idx_retention (deleted, retention_expires_at)
);

CREATE TABLE favorites (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id       BIGINT NOT NULL,                   -- 只允许发单方
  video_id      BIGINT NOT NULL,
  extend_days   SMALLINT NOT NULL DEFAULT 180,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_user_video (user_id, video_id)
);

CREATE TABLE retention_jobs (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  video_id      BIGINT NOT NULL,
  action        ENUM('delete','extend','hold') NOT NULL,
  run_at        DATETIME NOT NULL,
  state         TINYINT NOT NULL DEFAULT 0,        -- 0 待执行 1 完成 2 取消
  note          VARCHAR(255),
  KEY idx_run (state, run_at)
);

CREATE TABLE pay_orders (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  task_id       BIGINT NOT NULL,
  out_trade_no  VARCHAR(64) NOT NULL UNIQUE,
  transaction_id VARCHAR(64),
  amount_cents  INT NOT NULL,
  state         ENUM('created','paid','frozen','split','refunded','closed') NOT NULL DEFAULT 'created',
  paid_at       DATETIME, split_at DATETIME,
  KEY idx_task (task_id)
);

CREATE TABLE settlements (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  order_id      BIGINT NOT NULL,
  receiver_type ENUM('PERSONAL_OPENID','MERCHANT_ID') NOT NULL,
  receiver_openid VARCHAR(64),
  amount_cents  INT NOT NULL,
  out_no        VARCHAR(64) NOT NULL UNIQUE,
  state         TINYINT NOT NULL DEFAULT 0,
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE reviews (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  task_id       BIGINT NOT NULL,
  from_user     BIGINT NOT NULL, to_user BIGINT NOT NULL,
  score         TINYINT NOT NULL, comment VARCHAR(500),
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_task_from (task_id, from_user)
);

CREATE TABLE disputes (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  task_id       BIGINT NOT NULL,
  opened_by     BIGINT NOT NULL,
  reason        VARCHAR(255), detail TEXT,
  state         ENUM('open','reviewing','resolved','rejected') NOT NULL DEFAULT 'open',
  resolution    VARCHAR(255),
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_task (task_id)
);

CREATE TABLE audit_logs (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  actor_id      BIGINT,
  action        VARCHAR(64) NOT NULL,              -- task.transition / video.delete / split.success ...
  target        VARCHAR(64),
  payload       JSON,
  ip            VARCHAR(45),
  created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_target (target), KEY idx_created (created_at)
);

CREATE TABLE consents (
  id            BIGINT PRIMARY KEY AUTO_INCREMENT,
  user_id       BIGINT NOT NULL,
  kind          ENUM('terms','privacy','identity','video_record','location') NOT NULL,
  version       VARCHAR(16) NOT NULL,
  agreed_at     DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ip            VARCHAR(45),
  UNIQUE KEY uk_user_kind_ver (user_id, kind, version)
);
