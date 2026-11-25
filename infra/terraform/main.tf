# Phase 0 skeleton — NOT yet applied or validated. Review before `terraform apply`.

resource "google_artifact_registry_repository" "containers" {
  location      = var.region
  repository_id = "vowverse-${var.env}"
  format        = "DOCKER"
}

resource "google_storage_bucket" "uploads_raw" {
  name                        = "${var.project_id}-vowverse-uploads-raw-${var.env}"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced"

  # Allow direct browser PUT uploads from configured frontend origins.
  cors {
    origin          = var.cors_origins
    method          = ["PUT", "POST", "OPTIONS"]
    response_header = ["Content-Type", "Content-Length", "x-goog-resumable"]
    max_age_seconds = 3600
  }

  # Step 7 hardening: automatically remove abandoned/unfinalized uploads & noncurrent versions.
  lifecycle_rule {
    condition {
      age = 2
      matches_prefix = ["tenants/"]
      with_state = "ARCHIVED"
    }
    action {
      type = "Delete"
    }
  }

  lifecycle_rule {
    condition {
      days_since_noncurrent_time = 2
    }
    action {
      type = "Delete"
    }
  }
}

resource "google_storage_bucket" "media_public" {
  name                        = "${var.project_id}-vowverse-media-public-${var.env}"
  location                    = var.region
  uniform_bucket_level_access = true
  public_access_prevention    = "enforced" # served via short-lived signed URLs / CDN only
  versioning { enabled = true }
}

resource "google_pubsub_topic" "photo_uploads" {
  name = "vowverse-photo-uploads-${var.env}"
}

resource "google_sql_database_instance" "pg" {
  name             = "vowverse-pg-${var.env}"
  database_version = "POSTGRES_16"
  region           = var.region
  settings {
    tier              = "db-custom-1-3840" # smallest sensible; scale later
    availability_type = "ZONAL"            # REGIONAL for prod
    backup_configuration {
      enabled                        = true
      point_in_time_recovery_enabled = true
    }
    ip_configuration { ipv4_enabled = false }
  }
  deletion_protection = true
}

resource "google_sql_database" "app" {
  name     = "vowverse"
  instance = google_sql_database_instance.pg.name
}

resource "google_cloud_run_v2_service" "web" {
  name     = "vowverse-web-${var.env}"
  location = var.region
  template {
    scaling {
      min_instance_count = 0 # scale to zero = cheapest
      max_instance_count = 20
    }
    containers { image = var.web_image }
  }
}

resource "google_cloud_run_v2_service" "api" {
  name     = "vowverse-api-${var.env}"
  location = var.region
  template {
    scaling {
      min_instance_count = 0
      max_instance_count = 10
    }
    containers { image = var.api_image }
  }
}

resource "google_cloud_run_v2_service" "worker" {
  name     = "vowverse-worker-${var.env}"
  location = var.region
  template {
    max_instance_request_concurrency = 2 # bound sharp memory pressure
    scaling {
      min_instance_count = 0
      max_instance_count = 10
    }
    containers {
      image = var.worker_image
      resources {
        limits = {
          cpu    = "2"
          memory = "2Gi"
        }
      }
    }
  }
}

# Step 7 hardening: alert on failed worker processing HTTP 5xx bursts.
resource "google_monitoring_alert_policy" "worker_failures" {
  display_name = "Vowverse Photo Worker Failures (${var.env})"
  combiner     = "OR"
  conditions {
    display_name = "Cloud Run worker 5xx rate"
    condition_threshold {
      filter          = "resource.type = \"cloud_run_revision\" AND resource.labels.service_name = \"vowverse-worker-${var.env}\" AND metric.type = \"run.googleapis.com/request_count\" AND metric.labels.response_code_class = \"5xx\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = 5
      aggregations {
        alignment_period   = "60s"
        per_series_aligner = "ALIGN_RATE"
      }
    }
  }
}

# Step 7 hardening: storage egress/bytes monitoring alert.
resource "google_monitoring_alert_policy" "storage_egress_alert" {
  display_name = "Vowverse Media Bucket Egress Spike (${var.env})"
  combiner     = "OR"
  conditions {
    display_name = "Media public bucket sent bytes"
    condition_threshold {
      filter          = "resource.type = \"gcs_bucket\" AND resource.labels.bucket_name = \"${google_storage_bucket.media_public.name}\" AND metric.type = \"storage.googleapis.com/network/sent_bytes_count\""
      duration        = "300s"
      comparison      = "COMPARISON_GT"
      threshold_value = 10737418240 # 10 GiB in 5m window
      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_SUM"
      }
    }
  }
}
