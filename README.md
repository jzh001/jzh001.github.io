# Zhiheng Jiang

Research homepage at <https://jzh001.github.io/>. The layout and stylesheet are adapted from [Minimal Light](https://github.com/yaoyao-liu/minimal-light/tree/3786d5d480d2cfb1e384ae83bf43752998d78f80) by Yaoyao Liu.

Profile icons are from [Font Awesome Free 6.7.2](https://github.com/FortAwesome/Font-Awesome/tree/6.7.2), licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Local development

With Ruby 3.2 or newer, run `bundle install` and `bundle exec jekyll serve`, then open <http://localhost:4000/>. Edit `index.md` for the homepage, `_config.yml` for profile links, and `assets/pdf/cv.pdf` for the CV.

Run the same build and smoke tests used in GitHub Actions with:

```sh
JEKYLL_ENV=production bundle exec jekyll build --strict_front_matter
python3 -m unittest discover -s test
```

GitHub Actions checks pull requests and pushes. The default branch publishes the tested output to the repository's existing `gh-pages` branch.
