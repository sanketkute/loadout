"""Draws the README diagrams as SVG files in this folder.

    python docs/img/make_diagrams.py

This file is a toolkit, not a style. Everything visual is in THEME below: design a look for
this project (readme skill, "Design a look") and fill it in. Change or add primitives as the
look needs. The script refuses to run while THEME still has its placeholder name.

Fixed for every look: text is stored as outlines, so the pictures need no font; each picture
brings its own background, light or dark after the reader's system setting. Fonts live in
docs/img/fonts/ with their licence file.

Change a diagram in its function below and run this again.
"""

from functools import lru_cache
from html import escape
from pathlib import Path

from fontTools.pens.svgPathPen import SVGPathPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont

HERE = Path(__file__).parent

# The look of this project's pictures. loadout lives inside the Claude desktop app, so the
# mock borrows that app's warm greys and plain sans: it should read as the app.
THEME = {
    "name": "claude-rail",
    "about": "The Claude desktop app: warm greys, one sans, hairline rules.",
    "fonts": {
        "sans": "IBMPlexSans-Regular.ttf",
        "sans-bold": "IBMPlexSans-SemiBold.ttf",
        "mono": "IBMPlexMono-Regular.ttf",
        "mono-bold": "IBMPlexMono-Medium.ttf",
    },
    # panel: the rail's surface; hover: a hovered row; note: the annotations' leader lines.
    "light": {"bg": "#f0eee6", "ink": "#1f1e1d", "mut": "#6f6c64", "rule": "#d9d6cc",
              "acc": "#c6613f", "tint": None, "panel": "#faf9f5", "hover": "#ecebe4"},
    "dark": {"bg": "#141413", "ink": "#ecebe6", "mut": "#9a978e", "rule": "#3a3935",
             "acc": "#d97757", "tint": None, "panel": "#262624", "hover": "#30302d"},
    "node_stroke": 1,
    "line_stroke": 1,
    "radius": 10,
    "dash": None,
    "head": (8, 6),
    "head_open": False,
    "focal_mark": None,
    "frame_radius": 12,
}

def _css(c):
    rules = [f".bg {{ fill: {c['bg']}; }}"]
    for k in ("ink", "mut", "acc"):
        rules.append(f".{k} {{ fill: {c[k]}; }} .{k}s {{ stroke: {c[k]}; }}")
    rules.append(f".rule {{ stroke: {c['rule']}; }}")
    rules.append(f".tint {{ fill: {c['tint'] or 'none'}; }}")
    rules += [f".{k} {{ fill: {v}; }}" for k, v in c.items() if k not in ("bg", "ink", "mut", "rule", "acc", "tint")]
    return "\n  ".join(rules)


def style():
    return (f"\n  {_css(THEME['light'])}\n  @media (prefers-color-scheme: dark) {{\n  "
            f"{_css(THEME['dark'])}\n  }}\n")


@lru_cache
def face(name: str):
    f = TTFont(HERE / "fonts" / THEME["fonts"][name])
    return f, f.getGlyphSet(), f.getBestCmap(), f["head"].unitsPerEm


def width(s: str, size: float, name: str) -> float:
    f, _, cmap, upm = face(name)
    return sum(f["hmtx"][cmap[ord(c)]][0] for c in s) * size / upm


class Svg:
    def __init__(self, w: int, h: int, label: str):
        self.w, self.h, self.label = w, h, label
        self.parts = [f'<rect class="bg" width="{w}" height="{h}" rx="{THEME["frame_radius"]}"/>']

    def text(self, x, y, s, size=14, f="sans", cls="ink", anchor="start"):
        font, gs, cmap, upm = face(f)
        k = size / upm
        if anchor != "start":
            x -= width(s, size, f) / (2 if anchor == "middle" else 1)
        d = []
        for c in s:
            g = cmap[ord(c)]
            pen = SVGPathPen(gs)
            gs[g].draw(TransformPen(pen, (k, 0, 0, -k, round(x, 2), y)))
            d.append(pen.getCommands())
            x += font["hmtx"][g][0] * k
        self.parts.append(f'<path class="{cls}" d="{"".join(d)}"/>')

    def rect(self, x, y, w, h, cls="inks", sw=None, filled=True):
        sw = THEME["node_stroke"] if sw is None else sw
        o, r = sw / 2, THEME["radius"]
        if filled and THEME["light"]["tint"]:
            self.parts.append(f'<rect class="tint" x="{x + o}" y="{y + o}" width="{w - sw}" '
                              f'height="{h - sw}" rx="{r}"/>')
        self.parts.append(f'<rect class="{cls}" x="{x + o}" y="{y + o}" width="{w - sw}" height="{h - sw}" '
                          f'rx="{r}" fill="none" stroke-width="{sw}"/>')

    def arrow(self, pts, cls="muts", head=True):
        """A connector of straight or right-angled segments, with this project's arrowhead."""
        hl, hw = THEME["head"]
        (x0, y0), (x1, y1) = pts[-2], pts[-1]
        dx, dy = (x1 > x0) - (x1 < x0), (y1 > y0) - (y1 < y0)
        end = (x1 - (hl - 1) * dx, y1 - (hl - 1) * dy) if head and not THEME["head_open"] else (x1, y1)
        d = "M" + " L".join(f"{x} {y}" for x, y in [*pts[:-1], end])
        dash = f' stroke-dasharray="{THEME["dash"]}"' if THEME["dash"] else ""
        sw = THEME["line_stroke"]
        self.parts.append(f'<path class="{cls}" d="{d}" fill="none" stroke-width="{sw}"{dash}/>')
        if not head:
            return
        if dx:
            a, b = (x1 - hl * dx, y1 - hw / 2), (x1 - hl * dx, y1 + hw / 2)
        else:
            a, b = (x1 - hw / 2, y1 - hl * dy), (x1 + hw / 2, y1 - hl * dy)
        if THEME["head_open"]:
            self.parts.append(f'<path class="{cls}" d="M{a[0]} {a[1]} L{x1} {y1} L{b[0]} {b[1]}" '
                              f'fill="none" stroke-width="{sw}"/>')
        else:
            self.parts.append(f'<path class="{cls[:-1]}" d="M{x1} {y1} L{a[0]} {a[1]} L{b[0]} {b[1]} z"/>')

    def bracket(self, x1, x2, y, label):
        """Which machine or process a group of nodes belongs to: a bracket with its name."""
        lw = width(label, 12, "sans") + 16
        mid = (x1 + x2) / 2
        sw = THEME["line_stroke"]
        self.parts.append(f'<path class="rule" d="M{x1 + .5} {y - 6} V{y + .5} H{mid - lw / 2} '
                          f'M{mid + lw / 2} {y + .5} H{x2 - .5} V{y - 6}" fill="none" stroke-width="{sw}"/>')
        self.text(mid, y + 4, label, 12, "sans", "mut", "middle")

    def node(self, x, y, w, name, sub=None, sub_f="sans", focal=False, h=56):
        sw = THEME["node_stroke"] + (1 if focal and THEME["focal_mark"] is None else 0)
        self.rect(x, y, w, h, "accs" if focal else "inks", sw)
        tx = x + 16
        if focal and THEME["focal_mark"] == "dot":
            self.parts.append(f'<circle class="acc" cx="{x + 18}" cy="{y + 19}" r="4"/>')
            tx = x + 30
        elif focal and THEME["focal_mark"] == "bar":
            self.parts.append(f'<rect class="acc" x="{x}" y="{y}" width="4" height="{h}"/>')
        if sub:
            self.text(tx, y + 24, name, 14, "sans-bold")
            self.text(tx, y + 42, sub, 12, sub_f, "mut")
        else:
            self.text(tx, y + h / 2 + 5, name, 14, "sans-bold")

    def save(self, name):
        body = "\n".join(self.parts)
        (HERE / name).write_text(
            f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {self.w} {self.h}" width="{self.w}" '
            f'height="{self.h}" role="img" aria-label="{escape(self.label)}">\n<style>{style()}</style>\n'
            f'{body}\n</svg>\n',
            encoding="utf-8")


HUES = {"skill": "#d97757", "mcp": "#6a9bcc", "agent": "#9b87c9", "none": "#9a978e"}


def loadout():
    """The row above the message box, and the side pane, one row hovered."""
    s = Svg(880, 440, "The row above the message box lists the last reply's skill, MCP server and "
                      "subagent; the side pane shows them with counts for the chat.")

    def square(x, y, hue):
        s.parts.append(f'<rect x="{x}" y="{y - 9}" width="8" height="8" rx="1.5" fill="{HUES[hue]}"/>')

    # -- left: the end of the chat, the row, the message box
    L, LW = 24, 456
    for y, w in ((48, 360), (64, 392), (80, 300), (112, 376), (128, 340), (144, 212)):
        s.parts.append(f'<rect class="mut" opacity="0.22" x="{L}" y="{y}" width="{w}" height="6" rx="3"/>')
    s.text(L, 340, "Last reply", 12, "sans", "mut")
    x = L + width("Last reply", 12, "sans") + 12
    for hue, name, extra in (("skill", "humanizer", ""), ("mcp", "Claude Browser", " ×3"),
                             ("agent", "claude-code-guide", "")):
        square(x, 340, hue)
        s.text(x + 13, 340, name, 12, "sans")
        x += 13 + width(name, 12, "sans")
        if extra:
            s.text(x, 340, extra, 12, "sans", "mut")
            x += width(extra, 12, "sans")
        x += 14
    s.text(L + LW, 340, "Details", 12, "sans", "mut", "end")
    s.parts.append(f'<rect class="panel" x="{L}" y="356" width="{LW}" height="60" rx="12"/>')
    s.rect(L, 356, LW, 60, "rule", 1, filled=False)
    s.text(L + 16, 384, "Reply to Claude", 13, "sans", "mut")

    # -- right: the side pane
    X, W = 504, 352
    x0, R = X + 20, X + W - 20
    s.parts.append(f'<rect class="panel" x="{X}" y="24" width="{W}" height="392" rx="10"/>')
    s.rect(X, 24, W, 392, "rule", 1, filled=False)
    s.text(x0, 54, "Skills & tools", 14, "sans")
    s.parts.append(f'<path class="muts" d="M{R - 4} 44 l8 8 m-8 0 l8 -8" stroke-width="1.5" fill="none"/>')
    s.parts.append(f'<path class="muts" d="M{R - 34} 52 l8 -8 m-5 0 h5 v5 m-8 3 v5 h5" '
                   f'stroke-width="1.5" fill="none"/>')
    s.parts.append(f'<path class="rule" d="M{X} 72.5 H{X + W}" stroke-width="1"/>')

    def row(y, hue, name, figure, aside=None):
        square(x0, y, hue)
        s.text(x0 + 16, y, name, 14, "sans")
        if aside:
            s.text(x0 + 16 + width(name, 14, "sans"), y, f" · {aside}", 14, "sans", "mut")
        s.text(R, y, figure, 14, "sans", "mut", "end")

    s.text(x0, 102, "Last reply", 14, "sans-bold")
    row(130, "skill", "humanizer", "1")
    s.parts.append(f'<rect class="hover" x="{X + 10}" y="142" width="{W - 20}" height="48" rx="6"/>')
    row(162, "mcp", "Claude Browser", "3")
    s.text(x0 + 16, 181, "Called navigate ×2, read_page", 12, "sans", "mut")
    row(212, "agent", "claude-code-guide", "1")
    s.text(x0, 236, "Built-in: Bash ×4, Read ×2", 12, "sans", "mut")

    s.text(x0, 274, "This chat", 14, "sans-bold")
    bw, by = R - x0, 288
    s.parts.append(f'<rect x="{x0}" y="{by}" width="{bw}" height="4" rx="2" fill="#8080802e"/>')
    bx = x0
    for hue, n in (("skill", 3), ("mcp", 5), ("agent", 1)):
        w = n / 9 * bw
        s.parts.append(f'<rect x="{bx:.1f}" y="{by}" width="{w - 2:.1f}" height="4" rx="2" fill="{HUES[hue]}"/>')
        bx += w
    for i, (hue, name, n) in enumerate((("skill", "Skills", "3"), ("mcp", "MCP servers", "2"),
                                        ("agent", "Subagents", "1"), ("none", "Plugins", "2"))):
        row(320 + i * 24, hue, name, n)

    # the pointer over the hovered row
    px, py = X + 236, 166
    s.parts.append(f'<path class="ink" d="M{px} {py} l0 15 l4 -4 l3 7 l2.5 -1 l-3 -7 l5.5 0 z"/>')
    s.save("loadout.svg")


if __name__ == "__main__":
    if THEME["name"] == "replace-me":
        raise SystemExit("Design this project's look first: fill in THEME at the top of this file "
                         "(readme skill, 'Design a look').")
    loadout()
