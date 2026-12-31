from html.parser import HTMLParser
from pathlib import Path
import unittest
from urllib.parse import unquote, urljoin, urlsplit
from xml.etree import ElementTree


SITE = Path("_site")
ORIGIN = "https://jzh001.github.io"


class Document(HTMLParser):
    def __init__(self, path):
        super().__init__()
        self.tags = []
        self.feed(path.read_text(encoding="utf-8"))

    def attributes(self, tag):
        return [attributes for name, attributes in self.tags if name == tag]

    def handle_starttag(self, tag, attrs):
        self.tags.append((tag, dict(attrs)))

    @property
    def ids(self):
        return [attributes["id"] for _, attributes in self.tags if "id" in attributes]


class SiteTests(unittest.TestCase):
    def test_homepage_has_research_links(self):
        home = Document(SITE / "index.html")
        self.assertEqual(len(home.attributes("h1")), 1)
        self.assertEqual(len(home.attributes("main")), 1)
        self.assertEqual(len(home.ids), len(set(home.ids)), "Duplicate homepage IDs")
        self.assertTrue({"about", "publications", "research-experience"} <= set(home.ids))
        self.assertNotIn("open-source", home.ids)

        links = {attributes.get("href") for attributes in home.attributes("a")}
        self.assertTrue({
            "https://arxiv.org/abs/2601.20753",
            "https://doi.org/10.1007/s13278-022-00863-2",
            "https://sites.google.com/view/chohsieh-research/home",
            "https://hats-ict.github.io/",
            "https://structures.computer/",
        } <= links)
        self.assertNotIn("https://www.a-star.edu.sg/ihpc", links)
        self.assertNotIn("https://www.ntu.edu.sg/spms", links)

        stylesheets = {link["href"] for link in home.attributes("link") if link.get("rel") == "stylesheet"}
        self.assertIn("/assets/css/style.css", stylesheets)
        self.assertTrue(home.attributes("img"), "The profile photo is missing")

    def test_homepage_theme_toggle_has_an_accessible_fallback(self):
        home = Document(SITE / "index.html")
        toggle = next(button for button in home.attributes("button") if button.get("id") == "theme-toggle")
        self.assertEqual(toggle.get("aria-label"), "Dark mode")
        self.assertEqual(toggle.get("aria-pressed"), "false")
        self.assertIn("hidden", toggle, "Hide the control until its script is initialized")
        self.assertEqual(home.attributes("script"), [{"src": "/assets/js/theme.js"}])

    def test_profile_icons_have_accessible_links(self):
        home = Document(SITE / "index.html")
        links = {link["aria-label"]: link.get("href") for link in home.attributes("a") if link.get("class") == "profile-icon"}
        self.assertEqual(links, {
            "CV (PDF)": "/assets/pdf/cv.pdf",
            "Google Scholar": "https://scholar.google.com/citations?user=MBfAK4MAAAAJ",
            "GitHub": "https://github.com/jzh001",
            "LinkedIn": "https://www.linkedin.com/in/jiangzhiheng/",
            "Email": "mailto:zhjiang@ucla.edu",
        })
        icons = {img.get("src") for img in home.attributes("img") if img.get("src", "").startswith("/assets/icons/")}
        self.assertEqual(len(icons), len(links))

    def test_local_links_assets_and_fragments_resolve(self):
        pages = list(SITE.rglob("*.html"))
        self.assertTrue(pages, "Build the site before running the tests")

        for page in pages:
            relative = page.relative_to(SITE).as_posix()
            document = Document(page)
            for tag, attribute in (("a", "href"), ("link", "href"), ("img", "src"), ("script", "src")):
                for attributes in document.attributes(tag):
                    reference = attributes.get(attribute, "")
                    with self.subTest(page=relative, reference=reference):
                        self.assertTrue(reference, f"Missing {attribute} on <{tag}>")
                        url = urlsplit(urljoin(f"{ORIGIN}/{relative}", reference))
                        if (url.scheme, url.netloc) != ("https", urlsplit(ORIGIN).netloc):
                            continue
                        target = SITE / unquote(url.path).lstrip("/")
                        if target.is_dir():
                            target /= "index.html"
                        self.assertTrue(target.is_file(), f"Missing generated file {target}")
                        if url.fragment and target.suffix == ".html":
                            self.assertIn(unquote(url.fragment), Document(target).ids)

    def test_graphalloc_game_has_entry_return_and_cpu_policy(self):
        home = Document(SITE / "index.html")
        self.assertTrue(any(link.get("href") == "/graphalloc-game/" for link in home.attributes("a")))
        game = Document(SITE / "graphalloc-game/index.html")
        self.assertIn({"class": "back-link", "href": "/#graphallocbench"}, game.attributes("a"))
        self.assertIn({"type": "module", "src": "/assets/sim/game.js"}, game.attributes("script"))
        tabs = {button["aria-controls"] for button in game.attributes("button") if button.get("role") == "tab"}
        self.assertEqual(tabs, {"simulation-view", "policy-comparison"})
        self.assertTrue(tabs <= set(game.ids))
        self.assertIn("scenario-settings", {dialog.get("id") for dialog in game.attributes("dialog")})
        self.assertTrue((SITE / "assets/sim/policy.json").is_file())
        self.assertFalse((SITE / "training").exists())

    def test_publication_figures_are_linked_and_described(self):
        home = Document(SITE / "index.html")
        images = {image["src"]: image for image in home.attributes("img")}
        links = {link.get("href") for link in home.attributes("a") if link.get("class") == "paper-figure"}
        for filename in ("graphallocbench.webp", "network_genres.webp"):
            with self.subTest(figure=filename):
                figure = f"/assets/img/publication_preview/{filename}"
                self.assertIn(figure, links)
                self.assertTrue(images.get(figure, {}).get("alt"))

    def test_deploy_contains_the_latest_pdf_and_no_demo_assets(self):
        pdf = (SITE / "assets/pdf/cv.pdf").read_bytes()
        self.assertTrue(pdf.startswith(b"%PDF-"))
        self.assertEqual(pdf, Path("assets/pdf/cv.pdf").read_bytes())
        self.assertTrue((SITE / ".nojekyll").is_file())
        self.assertTrue((SITE / "404.html").is_file())
        for path in ("blog", "readme_preview", "assets/js/search", "assets/audio", "assets/json", "test"):
            with self.subTest(path=path):
                self.assertFalse((SITE / path).exists())

    def test_legacy_routes_redirect(self):
        redirects = {
            "publications": "/#publications",
            "projects": "/#research-experience",
            "news": "/",
            "cv": "/assets/pdf/cv.pdf",
        }
        for route, target in redirects.items():
            with self.subTest(route=route):
                page = Document(SITE / route / "index.html")
                self.assertIn({"http-equiv": "refresh", "content": f"0; url={target}"}, page.attributes("meta"))
                self.assertIn({"href": target}, page.attributes("a"))

    def test_search_engine_metadata(self):
        home = Document(SITE / "index.html")
        self.assertIn({"rel": "canonical", "href": f"{ORIGIN}/"}, home.attributes("link"))
        icons = {link["href"] for link in home.attributes("link") if link.get("rel") == "icon"}
        self.assertEqual(icons, {"/favicon.ico", "/favicon.svg"})
        sitemap = ElementTree.parse(SITE / "sitemap.xml")
        self.assertEqual(sitemap.findtext(".//{*}loc"), f"{ORIGIN}/")
        self.assertIn(f"Sitemap: {ORIGIN}/sitemap.xml", (SITE / "robots.txt").read_text())
