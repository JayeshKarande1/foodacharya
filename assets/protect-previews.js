for (const event of ['contextmenu', 'dragstart']) {
  document.addEventListener(event, e => {
    if (e.target.closest('.poster-samples, .sign, #signStage, #sampleBody, #viewerModal canvas')) e.preventDefault();
  });
}
