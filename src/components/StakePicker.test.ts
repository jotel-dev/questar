import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { StakePicker } from './StakePicker';

it.each([['1', '1.2–2 XLM'], ['10', '12–20 XLM'], ['1.0000001', '1.2000001–2.0000002 XLM']])(
  'previews the contract payout range for %s XLM', (value, range) => {
    const html = renderToStaticMarkup(createElement(StakePicker, { value, onChange: () => {} }));
    expect(html).toContain(range);
  },
);
