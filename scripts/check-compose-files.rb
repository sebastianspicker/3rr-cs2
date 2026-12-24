# frozen_string_literal: true

# Checks the settings of the Compose examples that keep a deployment safe. Reads the
# parsed files, so a comment or an extra entry cannot satisfy a check.
# Usage: ruby scripts/check-compose-files.rb [REPOSITORY_ROOT]
require "yaml"

root = ARGV.fetch(0, File.expand_path("..", __dir__))
read = ->(path) { File.read(File.join(root, path), encoding: "UTF-8") }
panel_file, server_file = %w[control-plane server-runtime].map do |name|
  YAML.safe_load(read.call("deploy/compose/#{name}.compose.yaml"), aliases: false)
end
panel = panel_file.dig("services", "panel") || {}
redis = panel_file.dig("services", "redis") || {}
server = server_file.dig("services", "cs2-runtime") || {}
panel_env = panel["environment"] || {}
port = "${CS2_PORT:-27015}"

failures = []
check = ->(ok, rule) { failures << rule unless ok }

check.call(panel_file["services"].keys.sort == %w[panel redis], "the panel file defines panel and redis only")
check.call(server_file["services"].keys == %w[cs2-runtime], "the server file defines cs2-runtime only")
check.call(panel["ports"] == ["${PANEL_BIND_ADDRESS:-127.0.0.1}:3000:3000"], "the panel is published on loopback by default and nowhere else")
check.call(panel_env["TRUST_PROXY"] == "${TRUST_PROXY:-false}", "TRUST_PROXY is false by default")
check.call(panel_env["REDIS_URL"] == "${REDIS_URL:-redis://:${REDIS_PASSWORD:?Set REDIS_PASSWORD}@redis:6379}", "REDIS_URL uses the required password")
%w[SESSION_SECRET RCON_SECRET_KEY].each do |name|
  check.call(panel_env[name].to_s.start_with?("${#{name}:?"), "#{name} is required")
end
check.call(panel["read_only"] == true, "the panel's file system is read-only")
check.call(panel["cap_drop"] == ["ALL"], "the panel has no capabilities")

# Every documented setting reaches the panel, except the ones the example decides itself.
documented = read.call("docs/reference/env.md")[/^## Control plane$.*?^## /m].to_s.scan(/^\| `([A-Z_]+)`/).flatten
check.call(documented.length >= 20, "docs/reference/env.md lists the panel's settings")
(documented - %w[NODE_ENV SESSION_COOKIE_SECURE]).each do |name|
  check.call(panel_env.key?(name), "the documented setting #{name} is passed to the panel")
end

check.call(!redis.key?("ports"), "Redis publishes no port")
check.call(redis["image"].to_s.match?(/\A\S+@sha256:[0-9a-f]{64}\z/), "the Redis image has a digest")
command = redis["command"] || []
option = ->(name) { command[command.index(name) + 1] if command.include?(name) }
check.call(option.call("--appendonly") == "yes", "Redis writes its data to disk")
check.call(option.call("--requirepass").to_s.start_with?("${REDIS_PASSWORD:?"), "Redis requires a password")
check.call((redis["volumes"] || []).include?("panel-redis:/data"), "Redis keeps its data in panel-redis")
check.call((panel_file["volumes"] || {}).keys.sort == %w[panel-data panel-redis], "the panel's volumes keep their names")

check.call(server["image"].to_s.start_with?("${CS2_IMAGE:?"), "the CS2 image has no default")
check.call(server["ports"].is_a?(Array) && server["ports"].length == 2 &&
  server["ports"][0] == "#{port}:#{port}/udp" &&
  server["ports"][1].match?(/\A\$\{CS2_RCON_BIND_ADDRESS:\?[^}]+\}:#{Regexp.escape(port)}:#{Regexp.escape(port)}\/tcp\z/),
  "the server publishes its UDP port, and RCON only on a chosen address")
check.call(server_file["name"] && server_file["name"] != panel_file["name"] && server_file["name"] != "compose", "the two examples are separate projects")

example = read.call("server-bootstrap/env/server.env.example").scan(/^([A-Z0-9_]+)=/).flatten
server.to_s.scan(/\$\{([A-Z0-9_]+):\?/).flatten.uniq.each do |name|
  check.call(example.include?(name), "server.env.example names the required #{name}")
end

{ "panel" => panel, "redis" => redis, "cs2-runtime" => server }.each do |name, service|
  check.call(service["security_opt"] == ["no-new-privileges:true"], "#{name} cannot gain privileges")
  check.call(service.dig("logging", "options", "max-size"), "#{name} has a log limit")
end

unless failures.empty?
  warn "Compose check failed. These no longer hold:", failures.map { |rule| "- #{rule}" }
  exit 1
end
puts "Compose checks passed."
