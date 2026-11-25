output "web_url" { value = google_cloud_run_v2_service.web.uri }
output "api_url" { value = google_cloud_run_v2_service.api.uri }
output "media_bucket" { value = google_storage_bucket.media.name }
