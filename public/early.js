// An answer that is pressed before the page is ready is kept, and taken when it is.
document.addEventListener('click', (event) => {
  const button = event.target.closest && event.target.closest('[data-answer]');
  if (button && !window.started) window.early = button.dataset.answer;
});
