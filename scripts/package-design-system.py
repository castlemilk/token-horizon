#!/usr/bin/env python3
"""Package the web colors, shared icons and artwork for the offline manual."""
from pathlib import Path
import hashlib
import json
import re
import shutil
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile

repo = Path(__file__).resolve().parent.parent
kit = repo / 'token-horizon-design-system'
components = kit / 'components'
components.mkdir(exist_ok=True)
source = (repo / 'docs/icon-actions.js').read_text()
(components / 'icon-actions.js').write_text(source)
css = (repo / 'docs/horizon-system.css').read_text()
start = css.index('/* Shared icon action pattern.')
end = css.index('/* Landing page */', start)
(components / 'icon-actions.css').write_text(css[start:end])
navigation = (repo / 'docs/explore-nav.js').read_text()
icons = kit / 'assets/icons'


def export_icon(name, paths):
    title = name.replace('-', ' ').capitalize()
    (icons / (name + '.svg')).write_text(
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="24" height="24" '
        'fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="square" '
        f'stroke-linejoin="round"><title>{title}</title>{paths}</svg>\n')


def export_paths(text, names):
    for key, name in names.items():
        match = re.search(rf'''^    "?{re.escape(key)}"?: '([^']+)'(?:,|$)''', text, re.MULTILINE)
        if not match:
            raise ValueError('Missing shared icon: ' + key)
        export_icon(name, match[1])


export_paths(source, {name: name for name in ['crew', 'invite', 'about', 'share', 'close']})
export_paths(navigation, {'explorer': 'rings', 'providers': 'constellation', 'team-analytics': 'horizon-chart'})
landing = (repo / 'docs/index.html').read_text()
entry = re.search(r'<symbol id="arrow"[^>]*>(.*?)</symbol>', landing)
if not entry:
    raise ValueError('Missing landing arrow')
export_icon('sign-in', entry[1])
for name in ['crew', 'notch', 'share', 'widgets']:
    shutil.copyfile(icons / (name + '.svg'), repo / 'docs/assets/cosmos' / (name + '.svg'))


# One editable SVG per symbol. The site and the icon download use the same sprite.
svg_files = sorted(icons.glob('*.svg'))
names = {p.stem for p in svg_files}
groups = re.findall(r'data-icons="([^"]+)"', (kit / 'index.html').read_text())
listed = [name for group in groups for name in group.split()]
if sorted(names) != sorted(listed):
    raise ValueError('Each icon must appear exactly once in the manual')
for page in [repo / 'docs/docs/index.html', *(repo / 'docs/blog').glob('*.html')]:
    missing = set(re.findall(r'icons[.]svg[^#"]*#([\w-]+)', page.read_text())) - names
    if missing:
        raise ValueError(f'{page} uses missing icons: {missing}')

ns = 'http://www.w3.org/2000/svg'
ET.register_namespace('', ns)
sprite = ET.Element(f'{{{ns}}}svg')
sprite.append(ET.Comment(' MCP paths from modelcontextprotocol/modelcontextprotocol docs/favicon.svg, '
                         'scaled and recolored. See https://github.com/modelcontextprotocol/modelcontextprotocol/blob/'
                         'f440e1ea5997b8d47a736435652f99ccb7b5eeed/LICENSE '))
for path in svg_files:
    svg = ET.parse(path).getroot()
    attrs = {k: v for k, v in svg.attrib.items() if k not in ('width', 'height')}
    symbol = ET.SubElement(sprite, f'{{{ns}}}symbol', id=path.stem, **attrs)
    symbol.extend(child for child in svg if child.tag != f'{{{ns}}}title')
sprite_file = repo / 'docs/assets/icons.svg'
ET.indent(sprite)
ET.ElementTree(sprite).write(sprite_file, encoding='utf-8')
with zipfile.ZipFile(kit / 'assets/icons.zip', 'w') as archive:
    for path in [*svg_files, sprite_file, icons / 'README.md', icons / 'MCP-LICENSE.txt']:
        archive.writestr(zipfile.ZipInfo(path.name), path.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)


blog = kit / 'assets/blog'
blog.mkdir(exist_ok=True)
for cover in (repo / 'docs/assets/blog').glob('*.webp'):
    if not cover.stem.endswith('-sm'):
        shutil.copyfile(cover, blog / cover.name)


def variables(block):
    return dict(re.findall(r'--th-([\w-]+):\s*([^;]+);', block))


# The manual retains its public token names. Derive shared colors from the site.
roles = {
    'canvas': 'bg', 'surface': 'surface', 'raised': 'surface-2', 'ink': 'text', 'muted': 'muted',
    'rule': 'rule', 'control-border': 'control', 'action': 'accent', 'on-action': 'accent-ink',
    'selected': 'selected', 'focus': 'accent', 'positive': 'success', 'negative': 'danger',
    'caution': 'warning', 'chart-1': 'accent',
}
theme = (repo / 'docs/theme.css').read_text()
tokens = kit / 'tokens.css'
text = tokens.read_text()
themes = {}
ratios = []


def luminance(color):
    channels = [int(color[i:i+2], 16) / 255 for i in (1, 3, 5)]
    linear = [v / 12.92 if v <= .04045 else ((v + .055) / 1.055) ** 2.4 for v in channels]
    return sum(value * weight for value, weight in zip(linear, (.2126, .7152, .0722)))


for mode, selector in [('light', '[data-th-system] {'), ('dark', '[data-th-system] [data-theme="dark"] {')]:
    palette = variables(theme.split(f'html[data-theme="{mode}"] {{', 1)[1].split('}', 1)[0])
    start = text.index(selector) + len(selector)
    end = text.index('}', start)
    block = text[start:end]
    colors = {name: palette[role] for name, role in roles.items()}
    if mode == 'light':
        brand = variables(css.split(':root {', 1)[1].split('}', 1)[0])
        colors.update({name: brand[name] for name in ['mineral', 'titanium', 'graphite', 'void', 'signal', 'forest']})
    block = re.sub(r'--th-([\w-]+): [^;]+;', lambda m: f'--th-{m[1]}: {colors[m[1]]};' if m[1] in colors else m[0], block)
    text = text[:start] + block + text[end:]
    themes[mode] = variables(block)
    for role in ['ink', 'muted', 'on-action', 'focus', 'control-border', 'positive', 'caution', 'negative']:
        fg = themes[mode][role]
        bg = themes[mode]['action' if role == 'on-action' else 'canvas']
        low, high = sorted([luminance(fg), luminance(bg)])
        ratio = (high + .05) / (low + .05)
        if ratio < (3 if role in ['control-border', 'focus'] else 4.5):
            raise ValueError(f'Insufficient contrast: {mode} {role}')
        ratios.append(dict(role=mode + ' ' + role, foreground=fg, background=bg, ratio=round(ratio, 2)))
themes['reducedMotion'] = variables(text.split('@media (prefers-reduced-motion: reduce)')[1])
tokens.write_text(text)
version = '1.3.0'
export = dict(name='Token Horizon', version=version, units='CSS values', source='tokens.css', themes=themes)
(kit / 'tokens.json').write_text(json.dumps(export, indent=2) + '\n')
(kit / 'contrast.json').write_text(json.dumps(ratios, indent=2) + '\n')

files = sorted(p for p in kit.rglob('*') if p.is_file() and not any(part.startswith('.') for part in p.relative_to(kit).parts))
publish = '--site' in sys.argv
if publish:
    tracked = subprocess.check_output(['git', 'ls-files', '-z', '--', kit.name], cwd=repo).decode().split('\0')
    extra = [p.relative_to(repo) for p in files if p.is_symlink() or str(p.relative_to(repo)) not in tracked]
    if extra:
        raise ValueError(f'Review untracked files and symlinks before publishing: {sorted(extra)}')

manifest = json.loads((kit / 'manifest.json').read_text())
manifest.update(name='Token Horizon', version=version, updatedAt='2026-12-12')
manifest['editorial'] = {'source': 'docs/assets/blog', 'files': sorted(p.name for p in blog.glob('*.webp'))}
manifest['vectors']['icons'] = len(svg_files)
manifest['vectors']['authorship'] = 'Original SVGs except the MCP mark. See assets/icons/README.md.'
manifest['webComponents'] = {'source': ['docs/icon-actions.js', 'docs/horizon-system.css', 'docs/theme.css', 'docs/explore-nav.js', 'docs/index.html'], 'sync': 'python3 scripts/package-design-system.py'}
manifest['files'] = [{'path': str(p.relative_to(kit)), 'bytes': p.stat().st_size, 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()} for p in files if p.name != 'manifest.json']
(kit / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
output = repo / 'token-horizon-design-system.zip'
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
    for p in files:
        entry = zipfile.ZipInfo(str(p.relative_to(repo)))
        archive.writestr(entry, p.read_bytes(), compress_type=zipfile.ZIP_DEFLATED)
print(f'Synced shared actions and packaged {len(files)} design-system files into {output.name}.')


if publish:
    # Keep the originals for download, and use the site's small previews while browsing.
    site = repo / 'docs/design'
    for source in files:
        dest = site / source.relative_to(kit)
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, dest)
    shutil.copyfile(output, site / output.name)
    page = site / 'index.html'
    html = page.read_text().replace('href="DESIGN_SYSTEM.md">Read the specification',
                                    'href="token-horizon-design-system.zip" download>Download the design kit')
    for art in (kit / 'assets/cosmos').glob('*.png'):
        preview = repo / 'docs/assets/cosmos' / (art.stem + '.webp')
        if preview.exists():
            html = html.replace(f'src="assets/cosmos/{art.name}"', f'src="../assets/cosmos/{preview.name}"')
    page.write_text(html)
    style = site / 'manual.css'
    style.write_text(style.read_text().replace('assets/cosmos/totality.png', '../assets/cosmos/totality.webp'))
