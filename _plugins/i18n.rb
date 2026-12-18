# frozen_string_literal: true

# Two-language blog (English by default, Turkish under /tr/) without
# third-party plugins:
#
# * Every page with `pagination: true` is paginated over the posts in its own
#   language (`paginator` works as with jekyll-paginate): /, /page2/, ...
#   and /tr/, /tr/page2/, ...
# * Category and tag pages per language: /categories/<slug>/, /tag/<slug>/
#   and /tr/categories/<slug>/, /tr/tag/<slug>/ (noindex, not in sitemap).
# * Posts and pages sharing a `ref` are linked as translations:
#   page.translations = { "en" => url, "tr" => url } (used for hreflang).
module Inarli
  class Pager
    def initialize(posts:, page:, per_page:, total_pages:, base:)
      @posts = posts
      @page = page
      @per_page = per_page
      @total_pages = total_pages
      @base = base
    end

    def self.path(base, num)
      num == 1 ? base : "#{base}page#{num}/"
    end

    def to_liquid
      prev_page = @page > 1 ? @page - 1 : nil
      next_page = @page < @total_pages ? @page + 1 : nil
      {
        "page"               => @page,
        "per_page"           => @per_page,
        "posts"              => @posts,
        "total_posts"        => @posts.size,
        "total_pages"        => @total_pages,
        "previous_page"      => prev_page,
        "previous_page_path" => prev_page && self.class.path(@base, prev_page),
        "next_page"          => next_page,
        "next_page_path"     => next_page && self.class.path(@base, next_page),
      }
    end
  end

  class Generator < Jekyll::Generator
    safe true
    priority :high # before jekyll-sitemap, so generated pages are listed

    def generate(site)
      @site = site
      @langs = Array(site.config["languages"] || ["en"])
      @default = site.config["default_lang"] || @langs.first
      posts = site.posts.docs.reverse # newest first
      @by_lang = @langs.to_h { |l| [l, posts.select { |p| lang_of(p) == l }] }

      link_translations(site.posts.docs)
      link_translations(site.pages)
      paginate
      taxonomies
    end

    private

    def lang_of(doc)
      doc.data["lang"] || @default
    end

    def prefix(lang)
      lang == @default ? "" : "/#{lang}"
    end

    def t(lang, key)
      @site.data.dig("i18n", lang, key)
    end

    def link_translations(docs)
      docs.select { |d| d.data["ref"] }.group_by { |d| d.data["ref"] }.each_value do |group|
        urls = group.to_h { |d| [lang_of(d), d.url] }
        group.each { |d| d.data["translations"] = urls }
      end
    end

    def new_page(dir, data, content = "")
      page = Jekyll::PageWithoutAFile.new(@site, @site.source, dir, "index.html")
      page.content = content
      page.data.merge!(data)
      @site.pages << page
      page
    end

    def paginate
      per_page = (@site.config["per_page"] || 10).to_i
      pages_by_num = Hash.new { |h, k| h[k] = {} }

      @site.pages.select { |p| p.data["pagination"] }.each do |template|
        lang = lang_of(template)
        posts = @by_lang.fetch(lang, [])
        total = [(posts.size.to_f / per_page).ceil, 1].max
        base = template.url

        (1..total).each do |num|
          page =
            if num == 1
              template
            else
              data = template.data.dup
              data["title"] = "#{t(lang, 'page')} #{num}"
              new_page(Pager.path(base, num), data, template.content)
            end
          page.pager = Pager.new(posts: posts.slice((num - 1) * per_page, per_page),
                                 page: num, per_page: per_page,
                                 total_pages: total, base: base)
          pages_by_num[num][lang] = page
        end
      end

      # Page N in one language is the translation of page N in the other.
      pages_by_num.each_value do |by_lang|
        urls = by_lang.transform_values(&:url)
        by_lang.each_value { |p| p.data["translations"] = urls }
      end
    end

    def taxonomies
      kinds = {
        "category" => [@site.config["category_dir"] || "categories", "categories"],
        "tag"      => [@site.config["tag_dir"] || "tag", "tags"],
      }
      @by_lang.each do |lang, posts|
        kinds.each do |kind, (dir, field)|
          terms = posts.flat_map { |p| Array(p.data[field]) }.uniq
          terms.each do |term|
            slug = Jekyll::Utils.slugify(term.to_s)
            next if slug.empty?

            new_page("#{prefix(lang)}/#{dir}/#{slug}", {
              "layout"  => "taxonomy",
              "lang"    => lang,
              "kind"    => kind,
              "term"    => term,
              "title"   => "#{t(lang, "#{kind}_title")}#{term}",
              "posts"   => posts.select { |p| Array(p.data[field]).include?(term) },
              "robots"  => "noindex, follow",
              "sitemap" => false,
            })
          end
        end
      end
    end
  end
end
