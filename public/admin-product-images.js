const input = document.querySelector('input[name="productImages"]');

if (input && typeof DataTransfer === 'function') {
  const previews = document.querySelector('.admin-upload-previews');
  const message = document.querySelector('.admin-upload-message');
  const urlFields = input.form.querySelectorAll('input[name="image"], input[name="images"]');
  const limit = Number(input.dataset.limit);
  const bytesPerImage = 5 * 1024 * 1024;
  let files = [];
  let previewUrls = [];

  function render(error = '') {
    const selection = new DataTransfer();
    for (const file of files) selection.items.add(file);
    input.files = selection.files;
    for (const url of previewUrls) URL.revokeObjectURL(url);
    previewUrls = [];
    previews.replaceChildren();
    previews.hidden = !files.length;
    message.textContent = error;
    message.hidden = !error;

    files.forEach((file, index) => {
      const item = document.createElement('li');
      const image = document.createElement('img');
      image.alt = '';
      image.src = URL.createObjectURL(file);
      previewUrls.push(image.src);
      const name = document.createElement('span');
      name.textContent = (index === 0 ? 'Cover · ' : '') + file.name;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'admin-button admin-secondary';
      remove.textContent = 'Remove';
      remove.setAttribute('aria-label', 'Remove ' + file.name);
      remove.addEventListener('click', () => {
        files.splice(index, 1);
        render();
      });
      item.append(image, name, remove);
      previews.append(item);
    });
  }

  input.addEventListener('change', () => {
    const additions = Array.from(input.files);
    if (!additions.length) return render();
    const retained = new Set(Array.from(urlFields, (field) => field.value.trim()).filter(Boolean));
    if (files.length + additions.length + retained.size > limit) {
      return render('A product can have up to 5 images. Clear a URL or remove a selected file first.');
    }
    if (additions.some((file) => file.size > bytesPerImage)) return render('Each image must be 5 MB or smaller.');
    if (additions.some((file) => !/^image\/(png|jpeg|webp)$/.test(file.type) &&
        (file.type || !/\.(png|jpe?g|webp)$/i.test(file.name)))) {
      return render('Choose PNG, JPEG, or WebP images.');
    }
    files.push(...additions);
    render();
  });
}
