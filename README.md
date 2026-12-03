# Shreeram Vaidhyanathan

Personal website (GitHub Pages, iamshreeram.github.io): a static page with a Reliability &
Operations summary and projects loaded from `data/projects.json` and GitHub.

## File tree

```
index.html            page
style/*.css           styles: style.css (themes, mobile, print), effects.css (accents, glass, sheen), console.css, impact.css (Impact tiles, background canvas)
assets/js/            lib.js (no DOM), projects.js, ui.js (theme, nav), palette.js, fx.js, console*.js (explore console), ebpf*.js (decorative eBPF background)
data/projects.json    curated projects
resume.pdf            résumé linked from the header
tests/                node:test checks
```

## Run locally

```sh
python3 -m http.server 8000
```

Open http://localhost:8000. `file://` cannot load `data/projects.json`, so use a server.

## Add a project

**a) Edit `data/projects.json`.** Each entry is an object:

| Field         | Required | Notes                          |
| ------------- | -------- | ------------------------------ |
| `title`       | yes      | Card heading                   |
| `description` | yes      | One-line summary               |
| `details`     | no       | Bullet list (array of strings) |
| `url`         | one of   | Live link, `http(s)` only      |
| `repo`        | one of   | Source link, `http(s)` only    |
| `date`        | no       | `YYYY-MM`, shown as `Mon YYYY` |
| `featured`    | no       | `true` sorts the project first |
| `private`     | no       | `true`: closed source, no link, shows a "Private repository" badge |

One of `url` or `repo` is required unless `private` is `true`. Invalid entries are skipped.

```json
{ "title": "Example", "description": "Short summary.", "details": ["First point"],
  "repo": "https://github.com/iamshreeram/example", "date": "2024-05" }
```

**b) Or give a public GitHub repo the topic `portfolio`.** It appears
automatically. Forks and archived repos are skipped; a curated entry wins over
a repo with the same link.

**To add when a link exists:** Budget Buyers (Nov 2014, backend for finding
inexpensive products). No public repo link was found, so it is unpublished.

## Tests and checks

```sh
node --test    # Node 18 or newer
```

Check 320, 375 and 1280 px widths: no sideways scroll, and every link works.

## Deploy

GitHub Pages serves `master` from the repository root; `.nojekyll` keeps files unchanged.

## License

See [LICENSE](LICENSE).
