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
  if (type === 'xlsx') {
    const bar = add('div','');
    bar.className = 'sheet-bar';
    const label = document.createElement('strong');
    label.textContent = 'Excel \u00b7 First ' + sample.shown + ' checkpoints';
    const zoom = document.createElement('button');
    zoom.className = 'btn btn-sm btn-outline';
    const view = add('div','');
    view.className = 'sheet-view';
    view.tabIndex = 0;
    const img = document.createElement('img');
    img.src = sample.src;
    img.alt = item.title + ', checklist rows 6 to 9';
    img.draggable = false;
    function setZoom(on) {
      view.classList.toggle('expanded',on);
      zoom.textContent = on ? 'Fit sheet' : 'Zoom in';
      view.scrollLeft = 0;
    }
    zoom.onclick = img.onclick = () => setZoom(!view.classList.contains('expanded'));
    setZoom(false);
    bar.append(label,zoom);
    view.append(img);
  } else if (sample.src) {
    const img = add('img','');
    img.alt = 'Preview of ' + item.title;
    img.draggable = false;
    img.src = sample.src;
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
