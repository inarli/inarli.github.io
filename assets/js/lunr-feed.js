---
---
var hostname = "{{site.url}}{{site.baseurl}}";
var index = lunr(function () {
    this.field('title')
    this.field('content', {boost: 10})
    this.field('category')
    this.field('tags')
    this.ref('id')
});

{% assign count = 0 %}
{% for post in site.posts %}
    index.add({
      title: {{post.title | jsonify}},
      category: {{post.category | jsonify}},
      content: {{post.content | strip_html | jsonify}},
      tags: {{post.tags | jsonify}},
      id: {{count}}
    });
    {% assign count = count | plus: 1 %}
{% endfor %}

var store = [{% for post in site.posts %}{
    "title": {{post.title | jsonify}},
    "lang": {{ post.lang | default: site.default_lang | jsonify }},
    "link": {{ post.url | jsonify }},
    "image": {{ post.image | jsonify }},
    "date": {{ post.date | date: '%B %-d, %Y' | jsonify }},
    "category": {{ post.category | jsonify }},
    "excerpt": {{ post.content | strip_html | truncatewords: 20 | jsonify }}
}{% unless forloop.last %},{% endunless %}{% endfor %}]

$(document).ready(function() {
    $('#search-input').on('keyup', function () {
        var resultdiv = $('#results-container');
        if (!resultdiv.is(':visible'))
            resultdiv.show();
        var query = $(this).val();
        // Only show posts in the language of the current page.
        var lang = document.documentElement.lang;
        var result = index.search(query).filter(function (r) { return store[r.ref].lang === lang; });
        resultdiv.empty();
        $('.show-results-count').text(result.length + ' ' + ($('#search-input').data('results-label') || 'Results'));
        for (var item in result) {
            var ref = result[item].ref;
            var searchitem = '<li><a href="'+ hostname + store[ref].link+'">'+store[ref].title+'</a></li>';
            resultdiv.append(searchitem);
        }
    });
});