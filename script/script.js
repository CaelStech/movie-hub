import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const supabaseUrl = 'https://tjzutvmydgaqohwmxazo.supabase.co';
const supabaseKey = 'sb_publishable_VWDJ_sKWRJrqpXI-rBiMKQ_JGV_EmjV';

const db = createClient(supabaseUrl, supabaseKey);

async function searchTMDB(query) {
  if (typeof query !== 'string' || !query.trim()) {
    throw new TypeError('Enter a search term.');
  }

  const { data, error } = await db.functions.invoke('tmdb', {
    body: { query: query.trim() },
  });

  if (error) {
    throw new Error(`TMDB search failed: ${error.message}`);
  }

  if (!data || !Array.isArray(data.results)) {
    const functionMessage = data && typeof data.message === 'string'
      ? ` The function replied: "${data.message}".`
      : '';
    throw new Error(
      `TMDB search returned an unexpected response.${functionMessage} ` +
      'Deploy the current supabase/functions/tmdb/index.ts function and set its TMDB_API_KEY secret.',
    );
  }

  return data.results;
}

window.searchTMDB = searchTMDB;

const authPage = document.querySelector('#auth-page');

if (authPage) {
  const signInForm = document.querySelector('#sign-in-form');
  const signUpForm = document.querySelector('#sign-up-form');
  const signInPanel = document.querySelector('#sign-in-panel');
  const signUpPanel = document.querySelector('#sign-up-panel');
  const authMessage = document.querySelector('#auth-message');
  const signedInPanel = document.querySelector('#signed-in-panel');
  const authForms = document.querySelector('#auth-forms');
  const returnTargets = new Set(['index.html', 'watchlist.html', 'history.html', 'explore.html']);
  const requestedTarget = new URLSearchParams(window.location.search).get('returnTo');
  const targetUrl = new URL(requestedTarget || 'index.html', window.location.href);
  const appDirectory = new URL('.', window.location.href).pathname;
  const targetName = targetUrl.pathname.slice(appDirectory.length);
  const returnTarget = targetUrl.origin === window.location.origin && returnTargets.has(targetName)
    ? `${targetName}${targetUrl.search}`
    : 'index.html';

  const showMessage = (message, isError = false) => {
    authMessage.textContent = message;
    authMessage.classList.toggle('auth-message--error', isError);
    authMessage.hidden = false;
  };

  document.querySelector('#show-sign-up').addEventListener('click', () => {
    signInPanel.hidden = true;
    signUpPanel.hidden = false;
    authMessage.hidden = true;
  });

  document.querySelector('#show-sign-in').addEventListener('click', () => {
    signUpPanel.hidden = true;
    signInPanel.hidden = false;
    authMessage.hidden = true;
  });

  signInForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(signInForm);
    try {
      const { error } = await db.auth.signInWithPassword({
        email: formData.get('email'),
        password: formData.get('password'),
      });

      if (error) {
        showMessage(error.message, true);
        return;
      }

      window.location.assign(returnTarget);
    } catch (error) {
      console.error('Could not sign in:', error);
      showMessage(`Could not sign in: ${error.message}`, true);
    }
  });

  signUpForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(signUpForm);
    try {
      const { data, error } = await db.auth.signUp({
        email: formData.get('email'),
        password: formData.get('password'),
        options: {
          emailRedirectTo: new URL('auth.html', window.location.href).toString(),
        },
      });

      if (error) {
        showMessage(error.message, true);
        return;
      }

      if (data.session) {
        window.location.assign(returnTarget);
        return;
      }

      showMessage('Check your email to confirm your account, then sign in.');
    } catch (error) {
      console.error('Could not create account:', error);
      showMessage(`Could not create account: ${error.message}`, true);
    }
  });

  document.querySelector('#sign-out-button').addEventListener('click', async () => {
    try {
      const { error } = await db.auth.signOut();
      if (error) {
        showMessage(error.message, true);
        return;
      }

      signedInPanel.hidden = true;
      authForms.hidden = false;
      showMessage('You are signed out.');
    } catch (error) {
      console.error('Could not sign out:', error);
      showMessage(`Could not sign out: ${error.message}`, true);
    }
  });

  db.auth.getSession().then(({ data, error }) => {
    if (error) {
      showMessage(`Could not check your session: ${error.message}`, true);
      return;
    }

    if (data.session) {
      authForms.hidden = true;
      signedInPanel.hidden = false;
      document.querySelector('#signed-in-email').textContent = data.session.user.email;
    }
  }).catch((error) => {
    console.error('Could not check auth session:', error);
    showMessage(`Could not check your session: ${error.message}`, true);
  });
}

const exploreGrid = document.querySelector('#titles-grid');

if (exploreGrid) {
  const searchInput = document.querySelector('#search');
  const genreSelect = document.querySelector('#genre');
  const typeSelect = document.querySelector('#type-filter');
  const status = document.querySelector('#explore-status');
  const resultCount = document.querySelector('#results-count');
  const showingCount = document.querySelector('#showing-count');
  let titles = [];

  const renderTitles = () => {
    const searchTerm = searchInput.value.trim().toLocaleLowerCase();
    const selectedGenre = genreSelect.value;
    const selectedType = typeSelect.value;
    const filteredTitles = titles.filter((title) => {
      const matchesSearch = (title.title || '').toLocaleLowerCase().includes(searchTerm);
      const matchesGenre = !selectedGenre || title.genre === selectedGenre;
      const matchesType = !selectedType || title.type === selectedType;
      return matchesSearch && matchesGenre && matchesType;
    });

    resultCount.textContent = String(filteredTitles.length);
    showingCount.textContent = String(filteredTitles.length);
    exploreGrid.replaceChildren();

    if (filteredTitles.length === 0) {
      status.textContent = titles.length ? 'No titles match your filters.' : 'No titles found.';
      status.hidden = false;
      return;
    }

    status.hidden = true;
    filteredTitles.forEach((title) => {
      const card = document.createElement('article');
      card.className = 'title-card explore-card';

      const info = document.createElement('div');
      info.className = 'title-info';

      const heading = document.createElement('h3');
      heading.textContent = title.title;
      info.append(heading);

      const runtime = title.runtime_minutes !== null && title.runtime_minutes !== undefined
        ? `${title.runtime_minutes} min`
        : null;
      const metadata = [title.type, title.genre, title.release_year, runtime]
        .filter((value) => value !== null && value !== undefined && value !== '');
      if (metadata.length) {
        const meta = document.createElement('p');
        meta.className = 'title-meta';
        meta.textContent = metadata.join(' · ');
        info.append(meta);
      }

      if (title.description) {
        const description = document.createElement('p');
        description.className = 'explore-description';
        description.textContent = title.description;
        info.append(description);
      }

      if (title.rating !== null && title.rating !== undefined) {
        const rating = document.createElement('p');
        rating.className = 'title-meta title-meta--strong';
        rating.textContent = `Rating: ${title.rating}`;
        info.append(rating);
      }

      card.append(info);
      exploreGrid.append(card);
    });
  };

  const loadTitles = async () => {
    status.hidden = false;
    status.className = 'explore-status';
    status.setAttribute('role', 'status');
    status.textContent = 'Loading titles...';

    const { data, error } = await db
      .from('titles')
      .select('id, title, type, genre, release_year, runtime_minutes, rating, description, poster_url, created_at')
      .order('created_at', { ascending: false });

    if (error) {
      console.error('Could not load titles:', error);
      status.className = 'explore-status explore-status--error';
      status.setAttribute('role', 'alert');
      status.textContent = `Could not load titles: ${error.message}`;
      resultCount.textContent = '0';
      showingCount.textContent = '0';
      return;
    }

    titles = data || [];
    const genres = [...new Set(titles.map((title) => title.genre).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b));
    genres.forEach((genre) => {
      const option = document.createElement('option');
      option.value = genre;
      option.textContent = genre;
      genreSelect.append(option);
    });

    renderTitles();
  };

  searchInput.addEventListener('input', renderTitles);
  genreSelect.addEventListener('change', renderTitles);
  typeSelect.addEventListener('change', renderTitles);
  loadTitles().catch((error) => {
    console.error('Could not load titles:', error);
    status.className = 'explore-status explore-status--error';
    status.setAttribute('role', 'alert');
    status.textContent = `Could not load titles: ${error.message}`;
    resultCount.textContent = '0';
    showingCount.textContent = '0';
  });
}

