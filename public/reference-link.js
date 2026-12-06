(() => {
  const replaceReferenceLogo = () => {
    const heading = [...document.querySelectorAll('header span')]
      .find((element) => element.textContent.trim() === 'Donors & Funding Opportunity');
    const brand = heading?.parentElement?.parentElement?.parentElement;
    const mark = brand?.firstElementChild;
    if (!mark || mark.querySelector('img')) return;

    const logo = document.createElement('img');
    logo.src = '/logo_comboni.jpeg';
    logo.alt = '';
    logo.style.cssText = 'width:100%;height:100%;object-fit:contain;border-radius:inherit;background:#fff;padding:2px';
    mark.replaceChildren(logo);
    observer.disconnect();
  };

  const observer = new MutationObserver(replaceReferenceLogo);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  replaceReferenceLogo();

  document.addEventListener('click', (event) => {
    const button = event.target.closest('button');
    if (!button || button.textContent.trim() !== 'Member Login') return;
    event.preventDefault();
    event.stopPropagation();
    window.location.assign('/login');
  }, true);
})();
