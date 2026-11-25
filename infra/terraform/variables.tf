variable "project_id" {
  type        = string
  description = "GCP project ID"
}

variable "region" {
  type    = string
  default = "asia-south1"
}

variable "env" {
  type    = string
  default = "dev"
}

variable "web_image" {
  type        = string
  description = "Container image for the web app"
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "api_image" {
  type        = string
  description = "Container image for the API"
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "worker_image" {
  type        = string
  description = "Container image for the image processing worker"
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}

variable "cors_origins" {
  type        = list(string)
  description = "Allowed frontend origins for direct browser uploads to uploads-raw"
  default     = ["https://vowverse.app", "http://localhost:3000"]
}
