#!/usr/bin/env ruby
# Checks that links inside the repository's Markdown files lead to an existing file and,
# with an anchor, to an existing heading. Runs on Ruby 2.6, which macOS ships.
# Usage: ruby scripts/check-doc-links.rb [REPOSITORY_ROOT]

require "open3"
require "pathname"
require "uri"

ROOT = Pathname.new(File.expand_path(ARGV.fetch(0, File.expand_path("..", __dir__)))).freeze

# The files Git would publish. A source archive has no Git data; there it is every file.
def markdown_files
  output, status = Open3.capture2e("git", "-C", ROOT.to_s, "ls-files", "-z", "--cached", "--others", "--exclude-standard", "--", "*.md")
  names = status.success? ? output.split("\0") : Dir.glob("**/*.md", File::FNM_DOTMATCH, base: ROOT.to_s)
  names.reject { |name| name.split("/").include?("node_modules") }.sort.map { |name| ROOT.join(name) }.select(&:file?)
end

# Yields each line outside fenced code. A fence ends with at least as many of the same mark.
def each_text_line(path)
  fence = nil
  path.each_line(encoding: "UTF-8").with_index(1) do |line, number|
    mark = line[/\A\s*(`{3,}|~{3,})/, 1]
    if fence
      fence = nil if mark && mark[0] == fence[0] && mark.length >= fence.length && line.strip == mark
    elsif mark
      fence = mark
    else
      yield line, number
    end
  end
end

# Anchors as GitHub builds them: lower case, punctuation removed, spaces to hyphens.
ANCHORS = Hash.new do |cache, path|
  counts = Hash.new(0)
  cache[path] = []
  each_text_line(path) do |line, _number|
    cache[path].concat(line.scan(/<[^>]*\b(?:id|name)="([^"]+)"/).flatten)
    heading = line[/\A {0,3}\#{1,6}\s+(.*?)(?:\s+#+)?\s*\z/, 1]
    next unless heading

    text = heading.gsub(/!?\[([^\]]*)\]\([^)]*\)/, "\\1").gsub(/<[^>]+>/, "")
    slug = text.downcase.gsub(/[^\p{Word}\- ]/, "").tr(" ", "-")
    cache[path] << (counts[slug].zero? ? slug : "#{slug}-#{counts[slug]}")
    counts[slug] += 1
  end
  cache[path]
end

# Inline links, reference definitions, and src or href in embedded HTML.
def destinations(line)
  text = line.gsub(/`[^`]*`/, "")
  text.scan(/\]\(\s*(?:<([^>]*)>|([^\s)]+))/).map(&:compact).flatten +
    text.scan(/^\s*\[[^\]]+\]:\s*<?([^\s>]+)/).flatten +
    text.scan(/\b(?:src|href)=["']([^"']+)["']/).flatten
end

def problem(path, destination)
  return if destination.match?(/\A[a-z][a-z0-9+.-]*:/i) || destination.start_with?("//")

  file, anchor = destination.split("#", 2)
  file = URI::DEFAULT_PARSER.unescape(file.to_s.split("?", 2).first.to_s)
  target = if file.empty? then path
           elsif file.start_with?("/") then ROOT.join(file.sub(%r{\A/+}, ""))
           else path.dirname.join(file)
           end.cleanpath
  return "missing file" unless target.exist?
  return if anchor.to_s.empty? || target.extname != ".md"

  "missing heading" unless ANCHORS[target].include?(URI::DEFAULT_PARSER.unescape(anchor))
end

files = markdown_files
abort "No Markdown files found in #{ROOT}" if files.empty?
failures = files.flat_map do |path|
  found = []
  each_text_line(path) do |line, number|
    destinations(line).each do |destination|
      reason = problem(path, destination)
      found << "#{path.relative_path_from(ROOT)}:#{number}: #{destination} (#{reason})" if reason
    end
  end
  found
end

unless failures.empty?
  warn "Broken repository-local Markdown links:"
  failures.each { |failure| warn "- #{failure}" }
  exit 1
end

puts "Documentation links passed (#{files.length} files)."
