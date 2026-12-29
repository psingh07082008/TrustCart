$('#f').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#go').disabled = true;
  $('#msg').innerHTML = '';
  try {
    const d = await api('/login', { method: 'POST', body: { email: $('#email').value, password: $('#pw').value } });
    location.href = d.role === 'manager' ? '/manager' : '/requester';
  } catch (err) {
    $('#msg').innerHTML = `<div class="al bad" role="alert">${esc(err.message)}</div>`;
    $('#go').disabled = false;
  }
});
