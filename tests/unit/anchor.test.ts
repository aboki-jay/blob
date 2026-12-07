// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { OVERLAY_TAG, describeElement, elementsInBox, isPrivateField, resolveAnchor } from '@/lib/anchor';
import { LIMITS, groupLabel } from '@/lib/types';

const $ = (selector: string) => document.querySelector(selector)!;

const CARDS = `
  <main>
    <h1>Studio</h1>
    <section class="card"><h2>Clear structure</h2><p>Find a place for every idea.</p><a class="more" href="/structure">Learn more</a></section>
    <section class="card"><h2>Room to create</h2><p>Explore and share feedback.</p><a class="more" href="/create">Learn more</a></section>
    <section class="card"><h2>A shared perspective</h2><p>Talk about the work.</p><a class="more" href="/shared">Learn more</a></section>
    <button id="cta" class="btn btn-primary css-1x2y3z9">Explore our work</button>
  </main>`;

beforeEach(() => {
  document.body.innerHTML = CARDS;
});

describe('describing an element', () => {
  it('records a selector, a little text, context and a readable label', () => {
    const d = describeElement($('#cta'));
    expect(d).toMatchObject({ selector: '#cta', tag: 'button', id: 'cta', text: 'Explore our work', label: 'Button “Explore our work”' });
    // Machine-made class names are left out.
    expect(d.classes).toEqual(['btn', 'btn-primary']);
    expect(d.offset).toEqual({ x: 1, y: 0 });
  });

  it('uses the nearest heading to tell repeated elements apart', () => {
    const links = document.querySelectorAll('a.more');
    expect(describeElement(links[0]!).context).toBe('Clear structure');
    expect(describeElement(links[2]!).context).toBe('A shared perspective');
    expect(describeElement(links[1]!).selector).toBe('body > main > section:nth-of-type(2) > a');
  });

  it('keeps only a link’s path, never its query string', () => {
    document.body.innerHTML = '<a href="https://example.com/reset?token=SECRET#frag">Reset</a>';
    expect(JSON.stringify(describeElement($('a')))).not.toContain('SECRET');
    expect(describeElement($('a')).attrs?.href).toBe('/reset');
  });

  it('never reads what a person typed', () => {
    document.body.innerHTML = `
      <form>
        <label>Card <input name="card" type="text" value="4111 1111 1111 1111"></label>
        <input id="pw" type="password" value="hunter2">
        <textarea name="notes">private notes</textarea>
        <div id="editor" contenteditable="true">draft <b>message</b></div>
        <select name="plan"><option selected>Secret plan</option></select>
      </form>`;
    ($('#pw') as HTMLInputElement).value = 'changed-by-user';
    for (const selector of ['input[name=card]', '#pw', 'textarea', '#editor', '#editor b', 'select', 'label', 'form']) {
      const json = JSON.stringify(describeElement($(selector)));
      expect(json, selector).not.toMatch(/4111|hunter2|changed-by-user|private notes|draft|message|Secret plan/);
    }
    expect(isPrivateField($('#editor b'))).toBe(true);
    expect(describeElement($('#pw')).label).toBe('Password field');
    // The field can still be found again, by its attributes.
    expect(resolveAnchor(describeElement($('textarea')))).toMatchObject({ status: 'found', element: $('textarea') });
  });
});

describe('finding it again', () => {
  it('finds an unchanged element', () => {
    const d = describeElement($('#cta'));
    document.body.innerHTML = CARDS; // a reload: same markup, new elements
    expect(resolveAnchor(d)).toMatchObject({ status: 'found', element: $('#cta') });
  });

  it('picks the right one among elements with the same text', () => {
    const second = document.querySelectorAll('a.more')[1]!;
    const d = describeElement(second);
    document.body.innerHTML = CARDS;
    const result = resolveAnchor(d);
    expect(result.status === 'found' && result.element.getAttribute('href')).toBe('/create');
  });

  it('follows a target that moved elsewhere on the page', () => {
    const d = describeElement($('#cta'));
    document.body.innerHTML = `<header><nav><span>Menu</span><button id="cta" class="btn">Explore our work</button></nav></header><main><h1>Studio</h1></main>`;
    expect(resolveAnchor(d)).toMatchObject({ status: 'found', element: $('#cta') });
  });

  it('follows a moved target that has no id, using its text', () => {
    document.body.innerHTML = '<main><p>Intro</p><button>Start free trial</button></main>';
    const d = describeElement($('button'));
    document.body.innerHTML = '<main><p>Intro</p><div><div><button>Other</button><button>Start free trial</button></div></div></main>';
    const result = resolveAnchor(d);
    expect(result.status === 'found' && result.element.textContent).toBe('Start free trial');
  });

  it('follows a repeated element when its section is reordered', () => {
    const d = describeElement(document.querySelectorAll('a.more')[0]!);
    const main = $('main');
    main.insertBefore(main.querySelectorAll('section')[2]!, main.querySelectorAll('section')[0]!);
    const result = resolveAnchor(d);
    // The selector now points at a look-alike in another card; the heading gives it away.
    expect(result.status === 'found' && result.element.getAttribute('href')).toBe('/structure');
  });

  it('reports a removed target as unavailable', () => {
    const d = describeElement($('#cta'));
    $('#cta').remove();
    expect(resolveAnchor(d)).toEqual({ status: 'unavailable', reason: 'missing' });
  });

  it('does not settle for a different element that took the same place', () => {
    document.body.innerHTML = '<ul><li>Apples</li><li>Bananas</li><li>Cherries</li></ul>';
    const d = describeElement(document.querySelectorAll('li')[1]!);
    document.body.innerHTML = '<ul><li>Apples</li><li>Dates</li><li>Cherries</li></ul>';
    expect(resolveAnchor(d)).toEqual({ status: 'unavailable', reason: 'missing' });
  });

  it('prefers "unavailable" over guessing between identical elements', () => {
    document.body.innerHTML = '<div><button>Buy</button></div>';
    const d = describeElement($('button'));
    document.body.innerHTML = '<section><p>New layout</p><span><button>Buy</button></span><span><button>Buy</button></span></section>';
    expect(resolveAnchor(d)).toEqual({ status: 'unavailable', reason: 'ambiguous' });
  });

  it('survives a selector that is no longer valid CSS', () => {
    const d = { ...describeElement($('#cta')), selector: 'main >> ??? [' };
    expect(resolveAnchor(d)).toMatchObject({ status: 'found', element: $('#cta') });
  });

  it('never resolves to Blob’s own interface', () => {
    document.body.innerHTML = '<main><button>Send</button></main>';
    const d = describeElement($('button'));
    document.body.innerHTML = `<${OVERLAY_TAG}><button>Send</button></${OVERLAY_TAG}>`;
    expect(resolveAnchor(d).status).toBe('unavailable');
  });
});

describe('choosing several elements with a box', () => {
  // The test browser lays nothing out, so each element is told where it is: left, top, width, height.
  const place = (selector: string, [left, top, width, height]: [number, number, number, number]) => {
    const el = $(selector);
    el.getBoundingClientRect = () => ({ left, top, width, height, right: left + width, bottom: top + height, x: left, y: top }) as DOMRect;
    return el;
  };
  const box = (left: number, top: number, right: number, bottom: number) => ({ left, top, right, bottom });

  /** A heading, a button and a row of three cards, laid out as a page would. */
  const layout = () => {
    document.body.innerHTML = `
      <main>
        <h1>Studio</h1>
        <button id="cta"><span>Explore</span></button>
        <div id="row">
          <section id="one"><h2>One</h2><p>First</p></section>
          <section id="two"><h2>Two</h2><p>Second</p></section>
          <section id="three"><h2>Three</h2><p>Third</p></section>
        </div>
      </main>`;
    place('main', [0, 0, 1000, 600]);
    place('h1', [20, 20, 400, 40]);
    place('#cta', [20, 80, 160, 40]);
    place('#cta span', [30, 90, 100, 20]);
    place('#row', [20, 200, 960, 200]);
    for (const [index, name] of ['one', 'two', 'three'].entries()) {
      place(`#${name}`, [20 + index * 320, 200, 320, 200]);
      place(`#${name} h2`, [30 + index * 320, 210, 200, 30]);
      place(`#${name} p`, [30 + index * 320, 250, 200, 30]);
    }
  };
  const ids = (found: { elements: Element[] }) => found.elements.map((el) => el.id || el.localName);

  it('takes only what is wholly inside, the outer element rather than its parts, in page order', () => {
    layout();
    // Around the first two cards. The third is cut by the box, and so is the row that holds them.
    expect(ids(elementsInBox(box(10, 190, 670, 410)))).toEqual(['one', 'two']);
    // Around the button and the two cards below it.
    expect(ids(elementsInBox(box(10, 70, 670, 410)))).toEqual(['cta', 'one', 'two']);
    // A box that only touches things takes nothing.
    expect(ids(elementsInBox(box(100, 100, 400, 300)))).toEqual([]);
  });

  it('takes the parts of a plain container when the container is all the box holds', () => {
    layout();
    // The whole row of cards: three cards, not one row.
    expect(ids(elementsInBox(box(10, 190, 990, 410)))).toEqual(['one', 'two', 'three']);
    // A button is not a container: it stays whole.
    expect(ids(elementsInBox(box(10, 70, 200, 130)))).toEqual(['cta']);
    // Nor is a container with words of its own beside its children.
    $('#row').prepend('Our work');
    expect(ids(elementsInBox(box(10, 190, 990, 410)))).toEqual(['row']);
  });

  it('never takes Blob’s own interface, hidden elements or things with no size', () => {
    layout();
    document.body.insertAdjacentHTML('beforeend', `<${OVERLAY_TAG}><button id="blob">Blob</button></${OVERLAY_TAG}><script id="code"></script>`);
    place(OVERLAY_TAG, [0, 0, 1000, 600]);
    // The row runs off the side of the box, so its cards are judged one by one.
    place('#row', [20, 200, 2000, 200]);
    place('#blob', [700, 80, 100, 40]);
    place('#code', [700, 130, 10, 10]);
    place('#two', [0, 0, 0, 0]);
    place('#two h2', [0, 0, 0, 0]);
    place('#two p', [0, 0, 0, 0]);
    ($('#three') as Element & { checkVisibility: () => boolean }).checkVisibility = () => false;
    ($('#three h2') as Element & { checkVisibility: () => boolean }).checkVisibility = () => false;
    ($('#three p') as Element & { checkVisibility: () => boolean }).checkVisibility = () => false;
    expect(ids(elementsInBox(box(10, 70, 990, 410)))).toEqual(['cta', 'one']);
  });

  it('stops at the most one comment can hold, and says there were more', () => {
    const items = Array.from({ length: LIMITS.anchors + 3 }, (_, index) => `<li id="item-${index}">Item ${index}</li>`).join('');
    document.body.innerHTML = `<p id="lead">List</p><ul>${items}</ul>`;
    place('#lead', [0, 0, 200, 20]);
    // The list is longer than the box, so its items are judged one by one.
    place('ul', [0, 20, 200, 5000]);
    document.querySelectorAll('li').forEach((li, index) => place(`#${li.id}`, [0, 20 + index * 30, 200, 30]));
    const all = elementsInBox(box(-1, -1, 300, 3000));
    expect(all.elements).toHaveLength(LIMITS.anchors);
    expect(all.more).toBe(true);
    expect(ids(all).slice(0, 3)).toEqual(['lead', 'item-0', 'item-1']);
    const few = elementsInBox(box(-1, 19, 300, 111));
    expect(ids(few)).toEqual(['item-0', 'item-1', 'item-2']);
    expect(few.more).toBe(false);
  });

  it('each chosen element is described like any other, and can be found again on its own', () => {
    layout();
    const { elements } = elementsInBox(box(10, 190, 990, 410));
    const anchors = elements.map((el) => describeElement(el));
    expect(anchors.map((a) => a.selector)).toEqual(['#one', '#two', '#three']);
    $('#two').remove();
    expect(anchors.map((a) => resolveAnchor(a).status)).toEqual(['found', 'unavailable', 'found']);
  });

  it('names a group after its first element, within the length a label may have', () => {
    const first = describeElement($('#cta'));
    expect(groupLabel([first])).toBe('Button “Explore our work”');
    expect(groupLabel([first, first, first])).toBe('Button “Explore our work” and 2 more');
    const long = { ...first, label: 'x'.repeat(LIMITS.label) };
    const named = groupLabel(Array.from({ length: LIMITS.anchors }, () => long));
    expect(named).toHaveLength(LIMITS.label);
    expect(named.endsWith(`… and ${LIMITS.anchors - 1} more`)).toBe(true);
  });
});
