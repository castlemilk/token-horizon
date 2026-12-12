# Token Horizon icons

Each SVG has a 24 by 24 view box. Use 16 pixels beside text, 24 in a toolbar or 32 in a larger preview. Keep a text label for unfamiliar concepts. For an icon-only button, put the accessible name on the button.

The icon ZIP also includes `icons.svg`. Serve it from the same origin as your page. Each symbol uses its filename without the extension and inherits the surrounding text color.

```html
<svg width="16" height="16" aria-hidden="true">
  <use href="icons.svg#context"></use>
</svg>
Context
```

## MCP

The MCP icon uses the [Model Context Protocol project's favicon](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/f440e1ea5997b8d47a736435652f99ccb7b5eeed/docs/favicon.svg). We kept its three paths, removed the background and adapted the scale, stroke weight and color to this set. See the [upstream license](MCP-LICENSE.txt).
