const fileSamples = fetch('/samples/index.json').then(r => r.json()).catch(() => ({}));
const sampleDialog = document.getElementById('fileSample');
function showSample(item, sample, pack) {
  const body = document.getElementById('sampleBody');
  const type = item.itemType;
  document.getElementById('sampleTitle').textContent = item.title;
  document.getElementById('sampleMeta').textContent = [type === 'image' ? 'PNG' : type.toUpperCase(), sample.label].join('   ·   ');
  body.replaceChildren();
  body.dataset.kind = type;
  function add(tag, value) {
    const child = document.createElement(tag);
    child.textContent = value;
    body.append(child);
    return child;
  }
  if (sample.src) {
    const img = add('img','');
    img.alt = 'Preview of ' + item.title;
    img.draggable = false;
    img.src = sample.src;
  } else if (type === 'xlsx') {
    add('h3','First ' + sample.lines.length + ' checkpoints');
    sample.lines.forEach(line => add('p',line));
  } else {
    add('small','SLIDE 02');
    add('h3',sample.heading);
    sample.lines.forEach(line => add('p',line));
  }
  if (!pack.owned && type !== 'image') {
    const strip = add('div','');
    strip.className = 'locked-strip';
    if (type === 'xlsx') {
      // Decorative lines only. No hidden checklist text is delivered.
      strip.classList.add('locked-rows');
      strip.setAttribute('aria-label','Additional checkpoints locked');
      for (let n=0; n<3; n++) strip.append(document.createElement('span'));
    } else {
      sample.locked.forEach((src,index) => {
        const tile = document.createElement('div');
        const thumbnail = document.createElement('img');
        thumbnail.alt = '';
        thumbnail.draggable = false;
        thumbnail.src = src;
        const caption = document.createElement('span');
        caption.textContent = (type === 'pdf' ? 'Page ' : 'Slide ') + (index + 3);
        tile.append(thumbnail,caption);
        strip.append(tile);
      });
    }
  }
  const action = document.getElementById('sampleBuy');
  action.hidden = pack.owned || !state.checkout || !pack.priceInr;
  action.textContent = 'Unlock pack for ₹' + pack.priceInr;
  action.onclick = () => {
    sampleDialog.close();
    startCheckout(pack.id);
  };
  document.getElementById('sampleNote').textContent = pack.owned ? 'Open the full file in your library.' : type === 'image' ? 'Full file included with this pack.' : 'Unlock this pack to see the rest.';
  sampleDialog.showModal();
  body.scrollTop = 0;
}
