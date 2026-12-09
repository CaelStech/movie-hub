import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const supabaseUrl = 'https://tjzutvmydgaqohwmxazo.supabase.co';
const supabaseKey = 'sb_publishable_VWDJ_sKWRJrqpXI-rBiMKQ_JGV_EmjV';

const db = createClient(supabaseUrl, supabaseKey);
const TMDB_IMAGE_BASE = 'https://image.tmdb.org/t/p/w500';
let guestSessionPromise = null;

function getPosterUrl(title) {
  const raw = title?.poster_url || title?.poster_path;
  if (typeof raw !== 'string' || !raw.trim()) return null;

  const value = raw.trim();
  if (/^https?:\/\//i.test(value)) return value;
  if (/^[a-z][a-z\d+.-]*:/i.test(value)) return null;

  return `${TMDB_IMAGE_BASE}/${value.replace(/^\/+/, '')}`;
}

function createPoster(title) {
  const fallback = document.createElement('div');
  fallback.className = 'poster poster-fallback';
  fallback.textContent = 'Poster unavailable';
  fallback.setAttribute('role', 'img');
  fallback.setAttribute('aria-label', `Poster unavailable for ${title.title}`);

  const src = getPosterUrl(title);
  if (!src) return fallback;

  const image = document.createElement('img');
  image.className = 'poster';
  image.src = src;
  image.alt = `Poster for ${title.title}`;
  image.loading = 'lazy';
  image.decoding = 'async';
  image.addEventListener('error', () => image.replaceWith(fallback), { once: true });

  return image;
}

async function getOrCreateSession() {
  const { data, error } = await db.auth.getSession();
  if (error) {
    throw new Error(`Could not check your session: ${error.message}`);
  }
  if (data.session) {
    return data.session;
  }

  if (!guestSessionPromise) {
    guestSessionPromise = db.auth.signInAnonymously().then(({ data: guestData, error: guestError }) => {
      if (guestError) {
        if (/anonymous.*(?:disabled|not enabled)/i.test(guestError.message)) {
          throw new Error(
            'Guest sign-in is disabled for this Supabase project. Enable Anonymous Sign-Ins in its Auth settings.',
          );
        }
        throw new Error(`Could not start a guest session: ${guestError.message}`);
      }
      if (!guestData.session) {
        throw new Error('Supabase did not return a guest session.');
      }
      return guestData.session;
    }).finally(() => {
      guestSessionPromise = null;
    });
  }

  return guestSessionPromise;
}

async function getFunctionErrorMessage(error) {
  const response = error && error.context;
  if (response instanceof Response) {
    const responseText = await response.clone().text();
    if (responseText) {
      try {
        const body = JSON.parse(responseText);
        if (typeof body.error === 'string') {
          return body.error;
        }
        if (typeof body.message === 'string') {
          return body.message;
        }
      } catch {
        return responseText;
      }
    }
  }

  return error.message;
}

async function searchTMDB(query) {
  if (typeof query !== 'string' || !query.trim()) {
    throw new TypeError('Enter a search term.');
  }

  const { data, error } = await db.functions.invoke('tmdb', {
    body: { action: 'search', query: query.trim() },
  });

  if (error) {
    throw new Error(`TMDB search failed: ${await getFunctionErrorMessage(error)}`);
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

async function loadTrendingTMDB() {
  const { data, error } = await db.functions.invoke('tmdb', {
    body: { action: 'trending' },
  });

  if (error) {
    throw new Error(`Could not load trending titles: ${await getFunctionErrorMessage(error)}`);
  }

  if (!data || !Array.isArray(data.results)) {
    throw new Error(
      'TMDB trending returned an unexpected response. Deploy the current tmdb Edge Function.',
    );
  }

  return data.results;
}

async function addTMDBTitle(tmdbId, mediaType, accessToken) {
  if (typeof accessToken !== 'string' || !accessToken) {
    throw new Error('Supabase did not provide an access token for this session.');
  }

  const { data, error } = await db.functions.invoke('tmdb', {
    headers: { Authorization: `Bearer ${accessToken}` },
    body: { action: 'add', tmdbId, mediaType },
  });

  if (error) {
    throw new Error(`Could not add title to your watchlist: ${await getFunctionErrorMessage(error)}`);
  }

  if (!data || typeof data.alreadyAdded !== 'boolean') {
    throw new Error('The TMDB function returned an unexpected response while saving the title.');
  }

  return data;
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
  const sessionHeading = document.querySelector('#session-heading');
  const sessionDescription = document.querySelector('#session-description');
  const signOutButton = document.querySelector('#sign-out-button');
  const profileForm = document.querySelector('#profile-form');
  const profileDisplayName = document.querySelector('#profile-display-name');
  const profileEmailField = document.querySelector('#profile-email-field');
  const profileEmail = document.querySelector('#profile-email');
  const guestEmailNote = document.querySelector('#guest-email-note');
  const securityPanel = document.querySelector('#security-panel');
  const changePasswordButton = document.querySelector('#change-password-button');
  const passwordForm = document.querySelector('#password-form');
  const completedTitleCount = document.querySelector('#completed-title-count');
  const accountStatMessage = document.querySelector('#account-stat-message');
  let isAnonymousSession = false;
  let sessionUser = null;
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

  const loadCompletedTitleCount = async (userId) => {
    const { count, error } = await db
      .from('user_tmdb_titles')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('status', 'completed');

    if (error) {
      console.error('Could not load completed-title count:', error);
      completedTitleCount.textContent = '—';
      accountStatMessage.textContent = 'Could not load your completed-title count.';
      accountStatMessage.hidden = false;
      return;
    }

    completedTitleCount.textContent = String(count || 0);
    accountStatMessage.textContent = '';
    accountStatMessage.hidden = true;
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

  profileForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (!sessionUser) {
      showMessage('Your session is unavailable. Refresh the page and try again.', true);
      return;
    }

    const displayName = profileDisplayName.value.trim();
    const requestedEmail = profileEmail.value.trim();
    const emailChanged = !isAnonymousSession && requestedEmail !== sessionUser.email;
    const updates = {
      data: {
        ...(sessionUser.user_metadata || {}),
        display_name: displayName,
      },
    };
    if (emailChanged) {
      updates.email = requestedEmail;
    }

    const saveButton = profileForm.querySelector('button[type="submit"]');
    saveButton.disabled = true;
    saveButton.textContent = 'Saving...';
    try {
      const { data, error } = await db.auth.updateUser(updates);
      if (error) {
        throw error;
      }

      if (data.user) {
        sessionUser = data.user;
      }
      profileDisplayName.value =
        sessionUser.user_metadata?.display_name || sessionUser.user_metadata?.full_name || '';
      if (!isAnonymousSession) {
        profileEmail.value = sessionUser.email || requestedEmail;
      }
      showMessage(emailChanged
        ? 'Profile saved. Check your email to confirm the new address.'
        : 'Profile updated.');
    } catch (error) {
      console.error('Could not update account profile:', error);
      showMessage(`Could not save your profile: ${error.message}`, true);
    } finally {
      saveButton.disabled = false;
      saveButton.textContent = 'Save changes';
    }
  });

  changePasswordButton.addEventListener('click', () => {
    passwordForm.hidden = false;
    changePasswordButton.hidden = true;
    passwordForm.querySelector('[name="newPassword"]').focus();
  });

  document.querySelector('#cancel-password-change').addEventListener('click', () => {
    passwordForm.reset();
    passwordForm.hidden = true;
    changePasswordButton.hidden = false;
  });

  passwordForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    const formData = new FormData(passwordForm);
    const newPassword = formData.get('newPassword');
    if (newPassword !== formData.get('confirmPassword')) {
      showMessage('The new passwords do not match.', true);
      return;
    }

    const submitButton = passwordForm.querySelector('button[type="submit"]');
    submitButton.disabled = true;
    submitButton.textContent = 'Updating...';
    try {
      const { error } = await db.auth.updateUser({ password: newPassword });
      if (error) {
        throw error;
      }

      passwordForm.reset();
      passwordForm.hidden = true;
      changePasswordButton.hidden = false;
      showMessage('Your password has been updated.');
    } catch (error) {
      console.error('Could not update password:', error);
      showMessage(`Could not update your password: ${error.message}`, true);
    } finally {
      submitButton.disabled = false;
      submitButton.textContent = 'Update password';
    }
  });

  signOutButton.addEventListener('click', async () => {
    if (
      isAnonymousSession &&
      !window.confirm('Ending this guest session will make its watchlist inaccessible from this browser. Continue?')
    ) {
      return;
    }

    try {
      const { error } = await db.auth.signOut();
      if (error) {
        showMessage(error.message, true);
        return;
      }

      signedInPanel.hidden = true;
      authForms.hidden = false;
      isAnonymousSession = false;
      sessionUser = null;
      showMessage('You are signed out.');
    } catch (error) {
      console.error('Could not sign out:', error);
      showMessage(`Could not sign out: ${error.message}`, true);
    }
  });

  db.auth.getSession().then(async ({ data, error }) => {
    if (error) {
      showMessage(`Could not check your session: ${error.message}`, true);
      return;
    }

    if (data.session) {
      sessionUser = data.session.user;
      authForms.hidden = true;
      signedInPanel.hidden = false;
      isAnonymousSession = Boolean(sessionUser.is_anonymous);
      profileDisplayName.value =
        sessionUser.user_metadata?.display_name || sessionUser.user_metadata?.full_name || '';
      profileEmail.value = sessionUser.email || '';
      profileEmail.disabled = isAnonymousSession;
      profileEmailField.hidden = isAnonymousSession;
      guestEmailNote.hidden = !isAnonymousSession;
      securityPanel.hidden = isAnonymousSession;

      if (isAnonymousSession) {
        sessionHeading.textContent = 'Guest session';
        sessionDescription.textContent =
          'End your guest session on this device.';
        signOutButton.textContent = 'End guest session';
      } else {
        sessionHeading.textContent = 'Session';
        sessionDescription.textContent = 'Sign out of Movie Hub on this device.';
        signOutButton.textContent = 'Sign out';
      }
      await loadCompletedTitleCount(sessionUser.id);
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
  const sectionTitle = document.querySelector('#discover-title');
  let defaultTMDBTitles = null;
  let tmdbResults = [];
  let searchTimer;
  let searchRequest = 0;
  let isSearching = false;
  let isLoading = true;
  let isLoadingTrending = false;
  let isSearchResults = false;
  const addedTMDBIds = new Set();

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.className = isError ? 'explore-status explore-status--error' : 'explore-status';
    status.setAttribute('role', isError ? 'alert' : 'status');
    status.hidden = !message;
  };

  const getGenres = (items) => [...new Set(
    items.flatMap((item) => (item.genre || '').split(',').map((genre) => genre.trim()).filter(Boolean)),
  )].sort((a, b) => a.localeCompare(b));

  const updateGenreOptions = (items) => {
    const selectedGenre = genreSelect.value;
    genreSelect.replaceChildren();

    const allGenres = document.createElement('option');
    allGenres.value = '';
    allGenres.textContent = 'All genres';
    genreSelect.append(allGenres);

    const genres = getGenres(items);
    genres.forEach((genre) => {
      const option = document.createElement('option');
      option.value = genre;
      option.textContent = genre;
      genreSelect.append(option);
    });

    genreSelect.value = genres.includes(selectedGenre) ? selectedGenre : '';
  };

  const renderTitleCard = (title, isTMDBResult) => {
    const card = document.createElement('article');
    card.className = 'explore-card';

    const posterFrame = document.createElement('div');
    posterFrame.className = 'explore-poster';
    posterFrame.append(createPoster(title));

    if (isTMDBResult) {
      const button = document.createElement('button');
      button.className = 'tmdb-add-button';
      button.type = 'button';
      const tmdbKey = `${title.media_type}:${title.id}`;
      const wasAdded = addedTMDBIds.has(tmdbKey);
      button.textContent = wasAdded ? 'In your list' : 'Add to list';
      button.classList.toggle('is-added', wasAdded);
      button.disabled = wasAdded;
      button.setAttribute(
        'aria-label',
        wasAdded ? `${title.title} is in your watchlist` : `Add ${title.title} to your watchlist`,
      );
      button.addEventListener('click', async () => {
        button.disabled = true;
        button.classList.add('is-loading');
        button.textContent = 'Adding...';
        button.setAttribute('aria-label', `Adding ${title.title} to your watchlist`);
        setStatus('');

        try {
          const session = await getOrCreateSession();
          const result = await addTMDBTitle(
            title.id,
            title.media_type,
            session.access_token,
          );
          addedTMDBIds.add(tmdbKey);
          button.classList.remove('is-loading');
          button.classList.add('is-added');
          button.textContent = result.alreadyAdded ? 'In your list' : 'Added to list';
          button.setAttribute('aria-label', `${title.title} is in your watchlist`);
          setStatus(result.alreadyAdded
            ? `${title.title} is already in your watchlist.`
            : `${title.title} was added to your watchlist.`);
        } catch (error) {
          console.error('Could not add TMDB title:', error);
          button.disabled = false;
          button.classList.remove('is-loading');
          button.textContent = 'Add to list';
          button.setAttribute('aria-label', `Add ${title.title} to your watchlist`);
          setStatus(error.message, true);
        }
      });
      posterFrame.append(button);
    }

    const info = document.createElement('div');
    info.className = 'explore-info';

    const heading = document.createElement('h3');
    heading.textContent = title.title;
    heading.title = title.title;
    info.append(heading);

    const typeLabel = title.type === 'series' ? 'Series' : 'Movie';
    const metadata = [title.release_year, typeLabel, title.genre]
      .filter((value) => value !== null && value !== undefined && value !== '');
    if (metadata.length) {
      const meta = document.createElement('p');
      meta.className = 'explore-meta';
      meta.textContent = metadata.join(' · ');
      info.append(meta);
    }

    card.append(posterFrame, info);
    return card;
  };

  const renderTitles = () => {
    const sourceTitles = tmdbResults;
    const searchTerm = searchInput.value.trim().toLocaleLowerCase();
    const selectedGenre = genreSelect.value;
    const selectedType = typeSelect.value;
    const filteredTitles = sourceTitles.filter((title) => {
      const matchesSearch = !searchTerm || (title.title || '').toLocaleLowerCase().includes(searchTerm);
      const titleGenres = (title.genre || '').split(',').map((genre) => genre.trim());
      const matchesGenre = !selectedGenre || titleGenres.includes(selectedGenre);
      const matchesType = !selectedType || title.type === selectedType;
      return matchesSearch && matchesGenre && matchesType;
    });

    resultCount.textContent = String(filteredTitles.length);
    showingCount.textContent = String(filteredTitles.length);
    exploreGrid.replaceChildren();
    sectionTitle.textContent = isSearchResults ? 'TMDB search results' : 'Discover something good';

    if (filteredTitles.length === 0) {
      if (isSearching || isLoading) {
        return;
      }
      const message = sourceTitles.length
        ? 'No titles match your filters.'
        : isSearchResults
          ? 'No TMDB titles found.'
          : 'No trending TMDB titles found.';
      setStatus(message);
      return;
    }

    setStatus('');
    filteredTitles.forEach((title) => {
      exploreGrid.append(renderTitleCard(title, true));
    });
  };

  const loadTrendingTitles = async () => {
    if (isLoadingTrending) {
      return;
    }

    isLoadingTrending = true;
    isLoading = true;
    setStatus('Loading trending titles from TMDB...');

    try {
      defaultTMDBTitles = await loadTrendingTMDB();
      if (!searchInput.value.trim()) {
        tmdbResults = defaultTMDBTitles;
        updateGenreOptions(defaultTMDBTitles);
      }
    } catch (error) {
      console.error('Could not load trending TMDB titles:', error);
      if (!searchInput.value.trim()) {
        setStatus(error.message, true);
        resultCount.textContent = '0';
        showingCount.textContent = '0';
      }
    } finally {
      isLoadingTrending = false;
      if (!searchInput.value.trim()) {
        isLoading = false;
        if (defaultTMDBTitles !== null) {
          renderTitles();
        }
      }
    }
  };

  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimer);
    const query = searchInput.value.trim();
    searchRequest += 1;
    isSearching = false;

    if (!query) {
      isSearchResults = false;
      if (defaultTMDBTitles === null) {
        tmdbResults = [];
        updateGenreOptions([]);
        isLoading = true;
        setStatus('Loading trending titles from TMDB...');
        loadTrendingTitles();
      } else {
        tmdbResults = defaultTMDBTitles;
        isLoading = false;
        updateGenreOptions(defaultTMDBTitles);
        renderTitles();
      }
      return;
    }

    isSearchResults = true;
    isLoading = false;
    tmdbResults = [];
    updateGenreOptions([]);
    resultCount.textContent = '0';
    showingCount.textContent = '0';
    exploreGrid.replaceChildren();
    isSearching = true;
    setStatus('Searching TMDB...');
    sectionTitle.textContent = 'TMDB search results';
    const currentRequest = searchRequest;

    searchTimer = setTimeout(async () => {
      try {
        const results = await searchTMDB(query);
        if (currentRequest !== searchRequest) {
          return;
        }

        tmdbResults = results;
        isSearching = false;
        updateGenreOptions(tmdbResults);
        renderTitles();
      } catch (error) {
        if (currentRequest !== searchRequest) {
          return;
        }

        console.error('Could not search TMDB:', error);
        isSearching = false;
        tmdbResults = [];
        resultCount.textContent = '0';
        showingCount.textContent = '0';
        exploreGrid.replaceChildren();
        setStatus(error.message, true);
      }
    }, 350);
  });

  genreSelect.addEventListener('change', renderTitles);
  typeSelect.addEventListener('change', renderTitles);
  loadTrendingTitles();
}

const watchlistPlan = document.querySelector('#list-plan');

if (watchlistPlan) {
  const status = document.querySelector('#watchlist-status');
  const searchInput = document.querySelector('#search');
  const typeSelect = document.querySelector('#type-filter');
  const sortSelect = document.querySelector('#sort');
  const collectionCount = document.querySelector('#collection-count');
  const planBadge = document.querySelector('#badge-plan');
  const planShown = document.querySelector('#shown-plan');
  const planTotal = document.querySelector('#total-plan');
  let savedTitles = [];

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.className = isError ? 'explore-status explore-status--error' : 'explore-status';
    status.setAttribute('role', isError ? 'alert' : 'status');
    status.hidden = !message;
  };

  const renderWatchlist = () => {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const selectedType = typeSelect.value;
    const sort = sortSelect.value;
    const filtered = savedTitles.filter((title) => {
      const matchesQuery = title.title.toLocaleLowerCase().includes(query);
      const matchesType = selectedType === 'all' || title.type === selectedType;
      return matchesQuery && matchesType;
    });

    filtered.sort((a, b) => {
      if (sort === 'title') {
        return a.title.localeCompare(b.title);
      }
      if (sort === 'year') {
        return (b.release_year || 0) - (a.release_year || 0);
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });

    watchlistPlan.replaceChildren();
    filtered.forEach((title) => {
      const card = document.createElement('article');
      card.className = 'title-card watchlist-card';

      const main = document.createElement('div');
      main.className = 'title-main';
      main.append(createPoster(title));

      const info = document.createElement('div');
      info.className = 'title-info';
      const heading = document.createElement('h3');
      heading.textContent = title.title;
      info.append(heading);

      const metadata = [title.type, title.genre, title.release_year, title.runtime_minutes && `${title.runtime_minutes} min`]
        .filter(Boolean);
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
      main.append(info);
      card.append(main);
      watchlistPlan.append(card);
    });

    const total = savedTitles.length;
    collectionCount.textContent = String(total);
    planBadge.textContent = String(total);
    planTotal.textContent = String(total);
    planShown.textContent = String(filtered.length);
    document.querySelector('#badge-watching').textContent = '0';
    document.querySelector('#total-watching').textContent = '0';
    document.querySelector('#shown-watching').textContent = '0';
    document.querySelector('#badge-done').textContent = '0';
    document.querySelector('#total-done').textContent = '0';
    document.querySelector('#shown-done').textContent = '0';

    if (filtered.length === 0 && savedTitles.length > 0) {
      setStatus('No titles match your filters.');
    } else if (savedTitles.length === 0) {
      setStatus('Your watchlist is empty. Search Explore and add titles to get started.');
    } else {
      setStatus('');
    }
  };

  const loadWatchlist = async () => {
    setStatus('Loading your watchlist...');
    const { data: sessionData, error: sessionError } = await db.auth.getSession();
    if (sessionError) {
      throw new Error(`Could not check your sign-in: ${sessionError.message}`);
    }
    if (!sessionData.session) {
      status.textContent = 'Sign in to view your existing watchlist, or ';
      const signInLink = document.createElement('a');
      signInLink.href = 'auth.html?returnTo=watchlist.html';
      signInLink.textContent = 'Sign in';
      const exploreLink = document.createElement('a');
      exploreLink.href = 'explore.html';
      exploreLink.textContent = 'browse Explore as a guest';
      status.append(signInLink, ' or ', exploreLink, ' to start a guest watchlist.');
      status.hidden = false;
      return;
    }

    const { data, error } = await db
      .from('user_tmdb_titles')
      .select('id, tmdb_id, title, type, genre, release_year, runtime_minutes, rating, description, poster_url, status, created_at')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Could not load your watchlist: ${error.message}`);
    }

    savedTitles = data || [];
    renderWatchlist();
  };

  searchInput.addEventListener('input', renderWatchlist);
  typeSelect.addEventListener('change', renderWatchlist);
  sortSelect.addEventListener('change', renderWatchlist);
  loadWatchlist().catch((error) => {
    console.error('Could not load your watchlist:', error);
    setStatus(error.message, true);
  });
}

