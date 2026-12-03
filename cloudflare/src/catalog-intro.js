// Public editorial examples. Rendering this section requires no catalog fetch or account data.
const pricing = './blog/pricing-evidence#worked-comparison';
const setup = './docs/#track-a-model';
const offer = 'https://platform.claude.com/docs/en/about-claude/pricing';
const views = {
  explorer: ['AI model explorer', 'Search by model and provider, then compare the input, output and cache rates for the listing you intend to use.',
    '<p>Compare <a href="./models?model=anthropic%2Fclaude-haiku-4.5">Claude Haiku 4.5</a> with <a href="./models?model=anthropic%2Fclaude-sonnet-4.6%40default">Claude Sonnet 4.6</a>. A gateway can publish a different rate for the same family.</p>'],
  cheapest: ['Compare AI model prices', 'The price table orders positive input rates in USD per million tokens. The output column belongs to the same offer. Cache use and output volume can change which offer costs less for a workload.',
    '<p>On 3 December 2026, one million uncached input tokens and 100,000 output tokens priced at USD 1.50 on Claude Haiku 4.5 and USD 4.50 on Claude Sonnet 4.6 under Anthropic’s standard global API rates. <a href="' + pricing + '">Reproduce the calculation</a>.</p>'],
  providers: ['AI model providers', 'Provider activity summarizes usage people chose to publish. The interactive table shows the selected period and the services through which those tokens were used.',
    '<p>For provider listings, browse <a href="./models?provider=anthropic">Anthropic models</a> or <a href="./models?provider=openai">OpenAI models</a>. A direct provider and a reseller may meter the same model separately.</p>'],
  plans: ['AI subscription plans', 'Compare the models and limits included in provider subscriptions. A covered request uses the terms of its plan. Metered API usage has a separate price.',
    '<p>Browse <a href="./models?plan=github-copilot">GitHub Copilot coverage</a> and check <a href="https://docs.github.com/en/copilot/get-started/plans">GitHub’s plan terms</a> for account eligibility and allowances.</p>']
};

export function addCatalogIntro(html, canonical) {
  const url = new URL(canonical);
  if (url.pathname !== '/models') return html;
  const tab = url.searchParams.get('tab') || 'explorer';
  if (!Object.hasOwn(views, tab)) return html;
  const [heading, summary, example] = views[tab];
  const body = '<section class="card" id="catalog-intro" data-tab="' + tab + '"><h1>' + heading + '</h1><p>' + summary + '</p>' + example +
    '<p><a href="' + offer + '">Anthropic API rates</a> · <a href="' + pricing + '">Pricing methodology</a> · <a href="' + setup + '">Track usage on your computer</a></p>' +
    '<nav aria-label="Catalog views"><a href="./models">Explorer</a> · <a href="./models?tab=cheapest">Cheapest</a> · <a href="./models?tab=providers">Providers</a> · <a href="./models?tab=plans">Plans</a></nav></section>';
  return html.replace(/(<div\b[^>]*\bid="view"[^>]*>)(\s*<\/div>)/i, (_, start, end) => start + body + end);
}
