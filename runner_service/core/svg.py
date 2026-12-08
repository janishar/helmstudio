"""SVG outputs (API 1.153, contracts/README.md "Image to SVG"): the `Svg` value {svg, width, height} is sanitised here
before it is stored, and its PNG poster drawn from the sanitised text (resvg: no scripts, no network).

The sanitiser is an allow-by-default tree walk over the stdlib parser with every active or outward part removed: a
DOCTYPE or entity is refused before parsing (no entity expansion at all); script, foreignObject, embedded documents,
media, SMIL and elements of other namespaces go; attributes of other namespaces (but xlink and xml) go; every on* attribute goes; an href that is not `#…` or an inline raster image goes; a
`url(…)` that is not `url(#…)`, a CSS escape, any at-rule and image-set() take their attribute or <style> element with them."""

import io
import re
import xml.etree.ElementTree as ET

import resvg_py
from PIL import Image

SVG_NS, XLINK_NS = "http://www.w3.org/2000/svg", "http://www.w3.org/1999/xlink"
ET.register_namespace("", SVG_NS)
ET.register_namespace("xlink", XLINK_NS)

MAX_BYTES = 4 * 1024 * 1024  # 30000 tokens of SVG is well under 1 MB
DROP = {"script", "foreignobject", "iframe", "object", "embed", "audio", "video", "canvas", "animate",
        "animatemotion", "animatetransform", "set", "discard", "handler", "listener",
        # HTML tags break out of <svg> when the text is inlined in a page (the HTML parser ignores namespaces)
        "img", "meta", "link", "base", "picture", "source", "frame", "frameset", "form", "input", "button"}  # fmt: skip
OUTWARD = {"src", "srcset", "background", "poster", "action", "formaction", "ping"}
SAFE_HREF = re.compile(r"^\s*(#|data:image/(png|jpeg|webp|gif);base64,)", re.IGNORECASE)
URL = re.compile(r"url\s*\(\s*['\"]?\s*([^)'\"\s]*)", re.IGNORECASE)


class SvgError(ValueError):
    pass


def local(name: str) -> str:
    return name.rsplit("}", 1)[-1]


def parse(text: str) -> ET.Element:
    """The root <svg> of `text`; SvgError when it has a DOCTYPE or entity, does not parse or is not an SVG."""
    if len(text.encode()) > MAX_BYTES:
        raise SvgError("is over 4 MB")
    if re.search(r"<!(DOCTYPE|ENTITY)", text, re.IGNORECASE):
        raise SvgError("has a DOCTYPE")
    try:
        root = ET.fromstring(text)
    except ET.ParseError as e:
        raise SvgError(f"does not parse ({e})") from None
    if local(root.tag) != "svg":
        raise SvgError("is not an SVG")
    return root


def dump(root: ET.Element) -> str:
    if root.tag == "svg":  # no namespace: an <img> draws nothing without it
        root.set("xmlns", SVG_NS)
    return ET.tostring(root, encoding="unicode")


XML_NS = "http://www.w3.org/XML/1998/namespace"
CSS_TRICKS = ("\\", "@", "image-set(")  # escapes hide url( and @import; any at-rule; image-set takes bare strings


def _bad_urls(value: str) -> bool:
    low = value.lower()
    return any(t in low for t in CSS_TRICKS) or any(not u.startswith("#") for u in URL.findall(value))


def _ns(name: str) -> str:
    return name[1:].split("}", 1)[0] if name.startswith("{") else ""


def sanitise(text: str) -> str:
    """`text` with every active or outward part removed (see the module doc)."""
    root = parse(text)
    ns = _ns(root.tag)  # every element in the root's namespace (SVG, or none)
    for el in list(root.iter()):
        for child in list(el):
            if (not isinstance(child.tag, str) or local(child.tag).lower() in DROP
                    or _ns(child.tag) != ns):  # fmt: skip
                el.remove(child)  # comments and processing instructions too
            elif local(child.tag) == "style" and _bad_urls("".join(child.itertext())):
                el.remove(child)
        for name in list(el.attrib):
            short, value = local(name).lower(), el.attrib[name]
            if (short.startswith("on") or short == "base" or short in OUTWARD or _ns(name) not in ("", XLINK_NS, XML_NS) or (short == "href" and not SAFE_HREF.match(value))
                    or _bad_urls(value)):  # fmt: skip
                del el.attrib[name]
    return dump(root)


def poster(text: str, width: int, height: int) -> Image.Image:
    """The SVG drawn at width × height on white (an <img> on a dark card shows the same as the gallery tile)."""
    try:
        png = resvg_py.svg_to_bytes(svg_string=text, width=width, height=height, background="#ffffff")
    except ValueError as e:
        raise SvgError(f"cannot be drawn ({e})") from None
    with Image.open(io.BytesIO(bytes(png))) as img:
        return img.convert("RGB")
