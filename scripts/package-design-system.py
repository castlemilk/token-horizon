#!/usr/bin/env python3
"""Package the web colors, shared icons and artwork for the offline manual."""
from pathlib import Path
import hashlib
import json
import re
import shutil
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
version = '1.2.0'
export = dict(name='Token Horizon', version=version, units='CSS values', source='tokens.css', themes=themes)
(kit / 'tokens.json').write_text(json.dumps(export, indent=2) + '\n')
(kit / 'contrast.json').write_text(json.dumps(ratios, indent=2) + '\n')

files = sorted(p for p in kit.rglob('*') if p.is_file() and not any(part.startswith('.') for part in p.relative_to(kit).parts))
manifest = json.loads((kit / 'manifest.json').read_text())
manifest.update(name='Token Horizon', version=version, updatedAt='2026-12-12')
manifest['editorial'] = {'source': 'docs/assets/blog', 'files': sorted(p.name for p in blog.glob('*.webp'))}
manifest['vectors']['icons'] = len(list((kit / 'assets/icons').glob('*.svg')))
manifest['webComponents'] = {'source': ['docs/icon-actions.js', 'docs/horizon-system.css', 'docs/theme.css', 'docs/explore-nav.js', 'docs/index.html'], 'sync': 'python3 scripts/package-design-system.py'}
manifest['files'] = [{'path': str(p.relative_to(kit)), 'bytes': p.stat().st_size, 'sha256': hashlib.sha256(p.read_bytes()).hexdigest()} for p in files if p.name != 'manifest.json']
(kit / 'manifest.json').write_text(json.dumps(manifest, indent=2) + '\n')
output = repo / 'token-horizon-design-system.zip'
with zipfile.ZipFile(output, 'w', zipfile.ZIP_DEFLATED) as archive:
    for p in files:
        archive.write(p, p.relative_to(repo))
print(f'Synced shared actions and packaged {len(files)} design-system files into {output.name}.')
