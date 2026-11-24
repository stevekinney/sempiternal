// Geometry the polish specs share: how wide a block of text runs, in characters, and where a block
// sits. A spec states a bound in the units a reader feels (characters per line, pixels from the
// heading edge), and the page is measured, so a restyle cannot slip past by changing a class name.

import type { Locator } from '@playwright/test';

/** The longest a line of running text may be, in characters. The section descriptions hold ~90. */
export const longestLineInCharacters = 90;

/** Whether a block's width fits `characters` of its own font, measured with a probe inside it. */
export async function widthInCharacters(block: Locator): Promise<{
  width: number;
  characters: number;
}> {
  return block.evaluate((element, characters) => {
    const probe = document.createElement('span');
    probe.style.cssText = `position:absolute;visibility:hidden;inline-size:${characters}ch;block-size:0`;
    element.append(probe);
    const limit = probe.getBoundingClientRect().width;
    probe.remove();
    const width = element.getBoundingClientRect().width;
    return { width, characters: (width / limit) * characters };
  }, longestLineInCharacters);
}
