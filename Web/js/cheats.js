// Cheat codes, as GTA V does them (neel_design_superjump.txt): hold Space and press Tab, and a box opens in the middle
// of the screen; type a code and press Enter. While it's open the game hears no keys (the box has them). Esc, or Tab
// again, closes it. Each code is one line of CHEATS.
import { isTypingInField } from './city-config.js';

export function createCheats({ cm, notice, blocked = () => false, keysHeldElsewhere = () => false }) {
  // code -> what it does; returns the words the notice shows
  const CHEATS = {
    SUPERJUMP: () => { cm.superJump = !cm.superJump; return `Super jump ${cm.superJump ? 'ON' : 'OFF'}`; },
    FLYCAR: () => { cm.flyCar = !cm.flyCar; return cm.flyCar ? 'Flying car ON: Space to take off in a car' : 'Flying car OFF'; }
  };

  const box = document.createElement('div');
  box.className = 'cheat-box';
  box.hidden = true;
  box.innerHTML = '<div class="cheat-title">Enter cheat code</div><input class="cheat-input" maxlength="24" autocomplete="off" spellcheck="false" aria-label="Cheat code">';
  document.body.append(box);
  const input = box.querySelector('input');
  let spaceDown = false;

  function open() {
    box.hidden = false;
    input.value = '';
    // what Space started is let go: no key stays held under the box, and a jump not yet off the ground doesn't happen
    cm.resetInput();
    const p = cm.entities.person;
    if (p.jumpPrep > 0) p.jumpPrep = 0;
    cm.keysSuspended = true;
    input.focus();
  }
  function close() {
    box.hidden = true;
    input.blur();
    cm.keysSuspended = keysHeldElsewhere();
  }
  function enter() {
    const code = input.value.toUpperCase().replace(/\s+/g, '');
    close();
    if (!code) return;
    const cheat = CHEATS[code];
    notice(cheat ? cheat() : 'Unknown code', 2);
  }

  const onKeyDown = (e) => {
    if (!e.isTrusted) return;
    if (e.code === 'Space') spaceDown = true;
    if (e.code !== 'Tab') return;
    if (!box.hidden) { e.preventDefault(); close(); return; }
    if (spaceDown && !isTypingInField(e) && !blocked()) { e.preventDefault(); open(); }
  };
  const onKeyUp = (e) => { if (e.code === 'Space') spaceDown = false; };
  const onBlur = () => { spaceDown = false; };
  window.addEventListener('keydown', onKeyDown, true);
  window.addEventListener('keyup', onKeyUp, true);
  window.addEventListener('blur', onBlur);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); enter(); }
    else if (e.key === 'Escape') { e.preventDefault(); close(); }
  });

  return {
    get open() { return !box.hidden; },
    dispose() {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('blur', onBlur);
      box.remove();
    }
  };
}
