function packCover(pack) {
  const cover = document.createElement('div');
  cover.className = 'cover';
  cover.dataset.pack = pack.id;
  cover.setAttribute('aria-hidden', 'true');
  const labels = new Map([['complete','Complete'],['business-checklists','Audit'],['schedule-4','Schedule 4'],['operations','Operations'],['horeca','Training']]);
  const title = document.createElement('b');
  title.textContent = labels.get(pack.id) || 'Resources';
  cover.append(title);
  return cover;
}

