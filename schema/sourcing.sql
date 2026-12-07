-- Additive, rerunnable creator sourcing tables for an existing inBFF MySQL 8 database.
CREATE TABLE IF NOT EXISTS sourcing_profiles (
  id VARCHAR(40) PRIMARY KEY,
  identity_key CHAR(64) NOT NULL,
  platform VARCHAR(16) NOT NULL,
  platform_profile_id VARCHAR(128),
  profile_url VARCHAR(1024) NOT NULL,
  display_name VARCHAR(255) NOT NULL,
  handle VARCHAR(255),
  country VARCHAR(100),
  languages_json JSON NOT NULL,
  followers BIGINT,
  typical_views BIGINT,
  evidence_json JSON NOT NULL,
  observed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY sourcing_profile_identity_unique (identity_key),
  KEY sourcing_profile_cache_idx (platform, observed_at)
);

CREATE TABLE IF NOT EXISTS sourcing_contacts (
  profile_id VARCHAR(40) PRIMARY KEY,
  email VARCHAR(255) NOT NULL,
  source_url VARCHAR(1024) NOT NULL,
  observed_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CONSTRAINT sourcing_contacts_profile_fk FOREIGN KEY (profile_id) REFERENCES sourcing_profiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sourcing_contact_suppressions (
  email_hash CHAR(64) PRIMARY KEY,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

CREATE TABLE IF NOT EXISTS sourcing_jobs (
  id VARCHAR(40) PRIMARY KEY,
  program_id VARCHAR(40) NOT NULL,
  user_id VARCHAR(40) NOT NULL,
  idempotency_key VARCHAR(128),
  brief_json JSON NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'queued',
  stage VARCHAR(100) NOT NULL DEFAULT 'queued',
  qualified_count INT NOT NULL DEFAULT 0,
  warnings_json JSON NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY sourcing_job_idempotency_unique (program_id, idempotency_key),
  KEY sourcing_job_owner_idx (user_id, program_id, created_at),
  CONSTRAINT sourcing_jobs_program_fk FOREIGN KEY (program_id) REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  CONSTRAINT sourcing_jobs_user_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sourcing_matches (
  id VARCHAR(40) PRIMARY KEY,
  program_id VARCHAR(40) NOT NULL,
  job_id VARCHAR(40) NOT NULL,
  profile_id VARCHAR(40) NOT NULL,
  score DECIMAL(5,2) NOT NULL,
  explanation TEXT NOT NULL,
  evidence_json JSON NOT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  UNIQUE KEY sourcing_match_program_profile_unique (program_id, profile_id),
  KEY sourcing_match_job_idx (job_id),
  CONSTRAINT sourcing_matches_program_fk FOREIGN KEY (program_id) REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  CONSTRAINT sourcing_matches_job_fk FOREIGN KEY (job_id) REFERENCES sourcing_jobs(id) ON DELETE CASCADE,
  CONSTRAINT sourcing_matches_profile_fk FOREIGN KEY (profile_id) REFERENCES sourcing_profiles(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS sourcing_invites (
  id VARCHAR(40) PRIMARY KEY,
  program_id VARCHAR(40) NOT NULL,
  match_id VARCHAR(40) NOT NULL,
  profile_id VARCHAR(40) NOT NULL,
  opt_out_token VARCHAR(64) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'queued',
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  sent_at TIMESTAMP(3) NULL,
  error TEXT,
  UNIQUE KEY sourcing_invite_program_profile_unique (program_id, profile_id),
  UNIQUE KEY sourcing_invite_opt_out_unique (opt_out_token),
  CONSTRAINT sourcing_invites_program_fk FOREIGN KEY (program_id) REFERENCES affiliate_programs(id) ON DELETE CASCADE,
  CONSTRAINT sourcing_invites_match_fk FOREIGN KEY (match_id) REFERENCES sourcing_matches(id) ON DELETE CASCADE,
  CONSTRAINT sourcing_invites_profile_fk FOREIGN KEY (profile_id) REFERENCES sourcing_profiles(id) ON DELETE CASCADE
);
