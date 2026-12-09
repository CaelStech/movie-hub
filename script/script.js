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

async function searchTMDB(query, page = 1) {
  if (typeof query !== 'string' || !query.trim()) {
    throw new TypeError('Enter a search term.');
  }
  if (!Number.isSafeInteger(page) || page < 1 || page > 500) {
    throw new TypeError('Page must be an integer between 1 and 500.');
  }

  const { data, error } = await db.functions.invoke('tmdb', {
    body: { action: 'search', query: query.trim(), page },
  });

  if (error) {
    throw new Error(`TMDB search failed: ${await getFunctionErrorMessage(error)}`);
  }

  if (!data || !Array.isArray(data.results) || !Number.isSafeInteger(data.totalPages)) {
    const functionMessage = data && typeof data.message === 'string'
      ? ` The function replied: "${data.message}".`
      : '';
    throw new Error(
      `TMDB search returned an unexpected response.${functionMessage} ` +
      'Deploy the current supabase/functions/tmdb/index.ts function and set its TMDB_API_KEY secret.',
    );
  }

  return { results: data.results, totalPages: data.totalPages };
}

async function loadTrendingTMDB(page = 1) {
  if (!Number.isSafeInteger(page) || page < 1 || page > 500) {
    throw new TypeError('Page must be an integer between 1 and 500.');
  }

  const { data, error } = await db.functions.invoke('tmdb', {
    body: { action: 'trending', page },
  });

  if (error) {
    throw new Error(`Could not load trending titles: ${await getFunctionErrorMessage(error)}`);
  }

  if (!data || !Array.isArray(data.results) || !Number.isSafeInteger(data.totalPages)) {
    throw new Error(
      'TMDB trending returned an unexpected response. Deploy the current tmdb Edge Function.',
    );
  }

  return { results: data.results, totalPages: data.totalPages };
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

async function invokeTMDBAction(body, accessToken) {
  const options = {
    body,
    ...(typeof accessToken === 'string' && accessToken
      ? { headers: { Authorization: `Bearer ${accessToken}` } }
      : {}),
  };
  const { data, error } = await db.functions.invoke('tmdb', options);
  if (error) {
    throw new Error(await getFunctionErrorMessage(error));
  }
  if (!data || typeof data !== 'object') {
    throw new Error('The TMDB function returned an unexpected response.');
  }
  return data;
}

function getTMDBMediaType(title) {
  if (title.media_type === 'movie' || title.media_type === 'tv') {
    return title.media_type;
  }
  if (title.type === 'movie') {
    return 'movie';
  }
  if (title.type === 'series') {
    return 'tv';
  }
  return null;
}

function createTitlePreviewTrigger(title, onClick, className = '') {
  const button = document.createElement('button');
  button.className = `title-preview-trigger ${className}`.trim();
  button.type = 'button';
  button.setAttribute('aria-label', `View details for ${title.title}`);
  button.append(createPoster(title));
  button.addEventListener('click', onClick);
  return button;
}

function openTitlePreview(title, options = {}) {
  const tmdbId = title.id || title.tmdb_id;
  const mediaType = getTMDBMediaType(title);
  if (!Number.isSafeInteger(tmdbId) || !mediaType) {
    return;
  }

  const dialog = document.createElement('dialog');
  dialog.className = 'title-preview-dialog';
  dialog.setAttribute('aria-labelledby', 'title-preview-heading');

  const closeButton = document.createElement('button');
  closeButton.className = 'title-preview-close';
  closeButton.type = 'button';
  closeButton.setAttribute('aria-label', 'Close title details');
  closeButton.textContent = '×';
  closeButton.addEventListener('click', () => dialog.close());

  const backdrop = document.createElement('div');
  backdrop.className = 'title-preview-backdrop';
  const backdropImage = document.createElement('img');
  backdropImage.alt = '';
  backdropImage.hidden = true;
  backdrop.append(backdropImage);

  const content = document.createElement('div');
  content.className = 'title-preview-content';
  const poster = createPoster(title);
  poster.classList.add('title-preview-poster');
  content.append(poster);

  const details = document.createElement('div');
  details.className = 'title-preview-details';
  const heading = document.createElement('h2');
  heading.id = 'title-preview-heading';
  heading.textContent = title.title;
  const metadata = document.createElement('p');
  metadata.className = 'title-preview-meta';
  const genres = document.createElement('div');
  genres.className = 'title-preview-genres';
  const overview = document.createElement('p');
  overview.className = 'title-preview-overview';
  const loadingMessage = document.createElement('p');
  loadingMessage.className = 'title-preview-message';
  loadingMessage.setAttribute('role', 'status');
  loadingMessage.setAttribute('aria-live', 'polite');
  loadingMessage.textContent = 'Loading title details...';

  const actionArea = document.createElement('div');
  actionArea.className = 'title-preview-actions';
  const actionMessage = document.createElement('p');
  actionMessage.className = 'title-preview-action-message';
  actionMessage.setAttribute('role', 'status');
  actionMessage.setAttribute('aria-live', 'polite');
  actionMessage.hidden = true;

  const renderDetails = (item) => {
    heading.textContent = item.title || title.title;
    const typeLabel = item.type === 'series' || mediaType === 'tv' ? 'Series' : 'Movie';
    const runtime = item.runtime_minutes === null || item.runtime_minutes === undefined
      ? ''
      : typeLabel === 'Series'
        ? `${item.runtime_minutes} min/episode`
        : `${Math.floor(item.runtime_minutes / 60)}h ${item.runtime_minutes % 60}m`;
    const seasons = typeLabel === 'Series' && Number.isInteger(item.number_of_seasons)
      ? `${item.number_of_seasons} ${item.number_of_seasons === 1 ? 'season' : 'seasons'}`
      : '';
    const tmdbRating = typeof item.rating === 'number' ? `TMDB ${item.rating.toFixed(1)}/10` : '';
    metadata.textContent = [
      typeLabel,
      item.release_year,
      seasons,
      runtime,
      tmdbRating,
    ].filter(Boolean).join(' · ');
    const genreNames = typeof item.genre === 'string'
      ? item.genre.split(',').map((genre) => genre.trim()).filter(Boolean)
      : [];
    genres.replaceChildren(...genreNames.map((genre) => {
      const tag = document.createElement('span');
      tag.className = 'title-preview-genre';
      tag.textContent = genre;
      return tag;
    }));
    overview.textContent = item.description || 'No synopsis is available for this title.';
    const backdropUrl = item.backdrop_url || item.backdrop_path;
    if (typeof backdropUrl === 'string' && backdropUrl) {
      backdropImage.src = /^https?:\/\//i.test(backdropUrl)
        ? backdropUrl
        : `https://image.tmdb.org/t/p/w1280/${backdropUrl.replace(/^\/+/, '')}`;
      backdropImage.hidden = false;
    }

    const posterUrl = getPosterUrl(item);
    if (posterUrl) {
      const detailPoster = document.createElement('img');
      detailPoster.className = 'poster title-preview-poster';
      detailPoster.src = posterUrl;
      detailPoster.alt = `Poster for ${item.title || title.title}`;
      poster.replaceWith(detailPoster);
    }
  };

  const updateActionMessage = (message, isError = false) => {
    actionMessage.textContent = message;
    actionMessage.classList.toggle('is-error', isError);
    actionMessage.hidden = !message;
  };

  if (typeof options.onAdd === 'function') {
    const addButton = document.createElement('button');
    addButton.className = 'btn-primary title-preview-add';
    addButton.type = 'button';
    const alreadyAdded = Boolean(options.alreadyAdded);
    addButton.textContent = alreadyAdded ? 'In your Watchlist' : 'Add to Watchlist';
    addButton.disabled = alreadyAdded;
    addButton.addEventListener('click', async () => {
      addButton.disabled = true;
      addButton.textContent = 'Adding...';
      updateActionMessage('');
      try {
        const result = await options.onAdd();
        addButton.textContent = result.alreadyAdded ? 'In your Watchlist' : 'Added to Watchlist';
        updateActionMessage(result.alreadyAdded
          ? 'This title is already in your Movie Hub Watchlist.'
          : 'Title added to your Movie Hub Watchlist.');
      } catch (error) {
        addButton.disabled = false;
        addButton.textContent = 'Add to Watchlist';
        updateActionMessage(error.message, true);
      }
    });
    actionArea.append(addButton);
  } else if (typeof options.onStatusChange === 'function') {
    const statusSelect = document.createElement('select');
    statusSelect.className = 'title-preview-status';
    statusSelect.setAttribute('aria-label', `Change Movie Hub status for ${title.title}`);
    [
      ['plan_to_watch', 'Plan to Watch'],
      ['watching', 'Currently Watching'],
      ['completed', 'Completed'],
    ].forEach(([value, label]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = label;
      statusSelect.append(option);
    });
    statusSelect.value = options.status;
    statusSelect.addEventListener('change', async () => {
      const previousStatus = title.status;
      statusSelect.disabled = true;
      updateActionMessage('');
      try {
        const updated = await options.onStatusChange(statusSelect.value);
        if (!updated) {
          throw new Error('Could not update the Movie Hub status.');
        }
        title.status = statusSelect.value;
        updateActionMessage(`Status updated to ${statusSelect.options[statusSelect.selectedIndex].text}.`);
      } catch (error) {
        statusSelect.value = previousStatus;
        updateActionMessage(error.message, true);
      } finally {
        statusSelect.disabled = false;
      }
    });
    actionArea.append(statusSelect);
  } else if (options.status) {
    const statusLabel = document.createElement('span');
    statusLabel.className = 'title-preview-status-label';
    statusLabel.textContent = `In your Watchlist · ${options.statusLabel || options.status}`;
    actionArea.append(statusLabel);
  }
  if (options.watchlistHref) {
    const watchlistLink = document.createElement('a');
    watchlistLink.className = 'title-preview-watchlist-link';
    watchlistLink.href = options.watchlistHref;
    watchlistLink.textContent = 'Open in My Watchlist';
    actionArea.append(watchlistLink);
  }

  details.append(heading, metadata, genres, overview, loadingMessage, actionArea, actionMessage);
  content.append(details);
  dialog.append(backdrop, closeButton, content);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) {
      dialog.close();
    }
  });
  dialog.addEventListener('cancel', (event) => {
    event.preventDefault();
    dialog.close();
  });
  const closeOnEscape = (event) => {
    if (event.key === 'Escape' && dialog.open) {
      event.preventDefault();
      dialog.close();
    }
  };
  document.addEventListener('keydown', closeOnEscape);
  dialog.addEventListener('close', () => {
    document.removeEventListener('keydown', closeOnEscape);
    dialog.remove();
  });
  document.body.append(dialog);
  dialog.showModal();

  invokeTMDBAction({ action: 'details', tmdbId, mediaType }).then((data) => {
    if (!dialog.open) {
      return;
    }
    renderDetails(data);
    loadingMessage.hidden = true;
  }).catch((error) => {
    if (!dialog.open) {
      return;
    }
    console.error('Could not load TMDB title details:', error);
    renderDetails(title);
    loadingMessage.textContent = error.message;
    loadingMessage.classList.add('is-error');
  });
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
  const tmdbConnectionStatus = document.querySelector('#tmdb-connection-status');
  const tmdbConnectButton = document.querySelector('#tmdb-connect-button');
  const tmdbDisconnectButton = document.querySelector('#tmdb-disconnect-button');
  let isAnonymousSession = false;
  let sessionUser = null;
  const callbackUrl = new URL(window.location.href);
  const callbackParams = callbackUrl.searchParams;
  const isTMDBCallback = callbackParams.get('tmdb_connect') === 'complete';
  const tmdbRequestToken = callbackParams.get('request_token');
  const tmdbApproved = callbackParams.get('approved') === 'true';
  if (isTMDBCallback) {
    callbackParams.delete('tmdb_connect');
    callbackParams.delete('request_token');
    callbackParams.delete('approved');
    window.history.replaceState({}, document.title, callbackUrl);
  }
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

  const updateTMDBConnectionStatus = (connected, username = null) => {
    tmdbConnectButton.hidden = connected;
    tmdbDisconnectButton.hidden = !connected;
    tmdbConnectionStatus.textContent = connected
      ? `Connected${username ? ` as ${username}` : ''}. Your TMDB session is stored securely.`
      : 'No TMDB account is connected.';
  };

  const loadTMDBConnectionStatus = async (session) => {
    tmdbConnectionStatus.textContent = 'Checking TMDB connection...';
    const data = await invokeTMDBAction(
      { action: 'tmdb_connection_status' },
      session.access_token,
    );
    updateTMDBConnectionStatus(Boolean(data.connected), data.username || null);
  };

  tmdbConnectButton.addEventListener('click', async () => {
    tmdbConnectButton.disabled = true;
    tmdbConnectionStatus.textContent = 'Starting TMDB authorization...';
    try {
      const { data, error } = await db.auth.getSession();
      if (error) {
        throw error;
      }
      if (!data.session) {
        throw new Error('Sign in to Movie Hub before connecting TMDB.');
      }
      const redirectTo = new URL('auth.html?tmdb_connect=complete', window.location.href).toString();
      const result = await invokeTMDBAction(
        { action: 'tmdb_connect_start', redirectTo },
        data.session.access_token,
      );
      if (typeof result.authorizationUrl !== 'string') {
        throw new Error('TMDB did not provide an authorization page.');
      }
      window.location.assign(result.authorizationUrl);
    } catch (error) {
      console.error('Could not start TMDB account connection:', error);
      tmdbConnectionStatus.textContent = error.message;
      showMessage(error.message, true);
      tmdbConnectButton.disabled = false;
    }
  });

  tmdbDisconnectButton.addEventListener('click', async () => {
    tmdbDisconnectButton.disabled = true;
    try {
      const { data, error } = await db.auth.getSession();
      if (error) {
        throw error;
      }
      if (!data.session) {
        throw new Error('Your Movie Hub session is unavailable. Sign in again.');
      }
      const result = await invokeTMDBAction(
        { action: 'tmdb_disconnect' },
        data.session.access_token,
      );
      updateTMDBConnectionStatus(false);
      if (result.warning) {
        showMessage(result.warning, true);
      } else {
        showMessage('Your TMDB account has been disconnected.');
      }
    } catch (error) {
      console.error('Could not disconnect TMDB account:', error);
      showMessage(error.message, true);
    } finally {
      tmdbDisconnectButton.disabled = false;
    }
  });

  const completeTMDBConnection = async (session) => {
    if (!isTMDBCallback) {
      return false;
    }
    if (!session) {
      showMessage('Sign in to Movie Hub, then reconnect your TMDB account.', true);
      return true;
    }
    if (!tmdbApproved) {
      updateTMDBConnectionStatus(false);
      showMessage('TMDB account connection was canceled.');
      return true;
    }
    if (!tmdbRequestToken) {
      showMessage('TMDB did not return an authorization token. Please try again.', true);
      return true;
    }

    tmdbConnectionStatus.textContent = 'Finishing TMDB connection...';
    tmdbConnectButton.disabled = true;
    try {
      const result = await invokeTMDBAction(
        { action: 'tmdb_connect_complete', requestToken: tmdbRequestToken },
        session.access_token,
      );
      updateTMDBConnectionStatus(Boolean(result.connected), result.username || null);
      showMessage('Your TMDB account is connected.');
    } catch (error) {
      console.error('Could not finish TMDB account connection:', error);
      tmdbConnectionStatus.textContent = error.message;
      showMessage(error.message, true);
    } finally {
      tmdbConnectButton.disabled = false;
    }
    return true;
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
      await Promise.all([
        loadCompletedTitleCount(sessionUser.id),
        completeTMDBConnection(data.session),
      ]);
      try {
        await loadTMDBConnectionStatus(data.session);
      } catch (connectionError) {
        console.error('Could not load TMDB connection status:', connectionError);
        tmdbConnectionStatus.textContent = connectionError.message;
      }
    } else if (isTMDBCallback) {
      await completeTMDBConnection(null);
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
  const loadMoreButton = document.querySelector('#load-more');
  let defaultTMDBTitles = null;
  let defaultTotalPages = 1;
  let tmdbResults = [];
  let currentPage = 0;
  let totalPages = 1;
  let searchTimer;
  let searchRequest = 0;
  let isSearching = false;
  let isLoading = true;
  let isLoadingTrending = false;
  let isLoadingMore = false;
  let isSearchResults = false;
  const addedTMDBIds = new Set();

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.className = isError ? 'explore-status explore-status--error' : 'explore-status';
    status.setAttribute('role', isError ? 'alert' : 'status');
    status.hidden = !message;
  };

  const updateLoadMoreButton = () => {
    loadMoreButton.hidden = currentPage >= totalPages;
    loadMoreButton.disabled = isLoadingMore;
    loadMoreButton.textContent = isLoadingMore ? 'Loading...' : 'Load more titles';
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
    const previewTrigger = createTitlePreviewTrigger(title, () => openTitlePreview(title, {
      alreadyAdded: addedTMDBIds.has(`${title.media_type}:${title.id}`),
      onAdd: isTMDBResult ? () => addTitleToList(addButton, true) : undefined,
    }));
    posterFrame.append(previewTrigger);

    let addButton;
    if (isTMDBResult) {
      addButton = document.createElement('button');
      addButton.className = 'tmdb-add-button';
      addButton.type = 'button';
      const tmdbKey = `${title.media_type}:${title.id}`;
      const wasAdded = addedTMDBIds.has(tmdbKey);
      addButton.textContent = wasAdded ? 'In your list' : 'Add to list';
      addButton.classList.toggle('is-added', wasAdded);
      addButton.disabled = wasAdded;
      addButton.setAttribute(
        'aria-label',
        wasAdded ? `${title.title} is in your watchlist` : `Add ${title.title} to your watchlist`,
      );
      addButton.addEventListener('click', () => addTitleToList(addButton));
      posterFrame.append(addButton);
    }

    const addTitleToList = async (button, throwOnError = false) => {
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
        addedTMDBIds.add(`${title.media_type}:${title.id}`);
        button.classList.remove('is-loading');
        button.classList.add('is-added');
        button.textContent = result.alreadyAdded ? 'In your list' : 'Added to list';
        button.setAttribute('aria-label', `${title.title} is in your watchlist`);
        setStatus(result.alreadyAdded
          ? `${title.title} is already in your watchlist.`
          : `${title.title} was added to your watchlist.`);
        return result;
      } catch (error) {
        console.error('Could not add TMDB title:', error);
        button.disabled = false;
        button.classList.remove('is-loading');
        button.textContent = 'Add to list';
        button.setAttribute('aria-label', `Add ${title.title} to your watchlist`);
        setStatus(error.message, true);
        if (throwOnError) {
          throw error;
        }
        return null;
      }
    };

    const info = document.createElement('div');
    info.className = 'explore-info';

    const heading = document.createElement('h3');
    const headingButton = document.createElement('button');
    headingButton.className = 'title-preview-heading-trigger';
    headingButton.type = 'button';
    headingButton.textContent = title.title;
    headingButton.addEventListener('click', () => openTitlePreview(title, {
      alreadyAdded: addedTMDBIds.has(`${title.media_type}:${title.id}`),
      onAdd: isTMDBResult ? () => addTitleToList(addButton, true) : undefined,
    }));
    heading.append(headingButton);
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
    updateLoadMoreButton();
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
      const data = await loadTrendingTMDB();
      defaultTMDBTitles = data.results;
      defaultTotalPages = data.totalPages;
      if (!searchInput.value.trim()) {
        tmdbResults = defaultTMDBTitles;
        currentPage = 1;
        totalPages = defaultTotalPages;
        updateGenreOptions(defaultTMDBTitles);
      }
    } catch (error) {
      console.error('Could not load trending TMDB titles:', error);
      if (!searchInput.value.trim()) {
        setStatus(error.message, true);
        resultCount.textContent = '0';
        showingCount.textContent = '0';
        currentPage = 0;
        totalPages = 1;
        updateLoadMoreButton();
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
    isLoadingMore = false;
    updateLoadMoreButton();

    if (!query) {
      isSearchResults = false;
      if (defaultTMDBTitles === null) {
        tmdbResults = [];
        currentPage = 0;
        totalPages = 1;
        updateGenreOptions([]);
        isLoading = true;
        setStatus('Loading trending titles from TMDB...');
        loadTrendingTitles();
      } else {
        tmdbResults = defaultTMDBTitles;
        currentPage = 1;
        totalPages = defaultTotalPages;
        isLoading = false;
        updateGenreOptions(defaultTMDBTitles);
        renderTitles();
      }
      return;
    }

    isSearchResults = true;
    isLoading = false;
    tmdbResults = [];
    currentPage = 0;
    totalPages = 1;
    updateLoadMoreButton();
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
        const data = await searchTMDB(query);
        if (currentRequest !== searchRequest) {
          return;
        }

        tmdbResults = data.results;
        currentPage = 1;
        totalPages = data.totalPages;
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

  loadMoreButton.addEventListener('click', async () => {
    if (isLoadingMore || currentPage >= totalPages) {
      return;
    }

    const requestedPage = currentPage + 1;
    const currentRequest = searchRequest;
    const query = searchInput.value.trim();
    isLoadingMore = true;
    updateLoadMoreButton();
    setStatus('Loading more titles...');

    try {
      const data = isSearchResults
        ? await searchTMDB(query, requestedPage)
        : await loadTrendingTMDB(requestedPage);
      if (currentRequest !== searchRequest) {
        return;
      }

      tmdbResults = [...tmdbResults, ...data.results];
      currentPage = requestedPage;
      totalPages = data.totalPages;
      if (!isSearchResults) {
        defaultTMDBTitles = tmdbResults;
        defaultTotalPages = totalPages;
      }
      updateGenreOptions(tmdbResults);
      renderTitles();
    } catch (error) {
      if (currentRequest !== searchRequest) {
        return;
      }
      console.error('Could not load more TMDB titles:', error);
      setStatus(error.message, true);
    } finally {
      if (currentRequest === searchRequest) {
        isLoadingMore = false;
        updateLoadMoreButton();
      }
    }
  });

  genreSelect.addEventListener('change', renderTitles);
  typeSelect.addEventListener('change', renderTitles);
  loadTrendingTitles();
}

const watchlistPlan = document.querySelector('#list-plan');

if (watchlistPlan) {
  const status = document.querySelector('#watchlist-status');
  const tmdbStatus = document.querySelector('#tmdb-watchlist-status');
  const tmdbGrid = document.querySelector('#tmdb-watchlist-grid');
  const tmdbAccount = document.querySelector('#tmdb-watchlist-account');
  const tmdbLoadMore = document.querySelector('#tmdb-watchlist-more');
  const searchInput = document.querySelector('#search');
  const typeSelect = document.querySelector('#type-filter');
  const sortSelect = document.querySelector('#sort');
  const collectionCount = document.querySelector('#collection-count');
  const planBadge = document.querySelector('#badge-plan');
  const planShown = document.querySelector('#shown-plan');
  const planTotal = document.querySelector('#total-plan');
  let savedTitles = [];
  let currentSession = null;
  let tmdbTitles = [];
  let tmdbPage = 0;
  let tmdbTotalPages = 1;
  let isLoadingTMDBPage = false;

  const STATUS_LABELS = {
    plan_to_watch: 'Plan to Watch',
    watching: 'Currently Watching',
    completed: 'Completed',
  };

  const columns = {
    plan_to_watch: {
      list: document.querySelector('#list-plan'),
      badge: document.querySelector('#badge-plan'),
      shown: document.querySelector('#shown-plan'),
      total: document.querySelector('#total-plan'),
    },
    watching: {
      list: document.querySelector('#list-watching'),
      badge: document.querySelector('#badge-watching'),
      shown: document.querySelector('#shown-watching'),
      total: document.querySelector('#total-watching'),
    },
    completed: {
      list: document.querySelector('#list-done'),
      badge: document.querySelector('#badge-done'),
      shown: document.querySelector('#shown-done'),
      total: document.querySelector('#total-done'),
    },
  };

  const columnKey = (title) => (columns[title.status] ? title.status : 'plan_to_watch');

  const PREVIEW_LIMIT = 4;
  const requestedStatus = new URLSearchParams(window.location.search).get('status');
  const focusStatus = requestedStatus && Object.hasOwn(columns, requestedStatus) ? requestedStatus : null;
  const board = document.querySelector('.board');

  if (focusStatus) {
    board.classList.add('board--focus');
    const backLink = document.createElement('a');
    backLink.className = 'link-accent back-link';
    backLink.href = 'watchlist.html';
    backLink.textContent = '← Back to all lists';
    board.before(backLink);
  }

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.className = isError ? 'explore-status explore-status--error' : 'explore-status';
    status.setAttribute('role', isError ? 'alert' : 'status');
    status.hidden = !message;
  };

  const setTMDBWatchlistStatus = (message, isError = false) => {
    tmdbStatus.textContent = message;
    tmdbStatus.className = isError ? 'explore-status explore-status--error' : 'explore-status';
    tmdbStatus.setAttribute('role', isError ? 'alert' : 'status');
    tmdbStatus.hidden = !message;
  };

  const renderTMDBWatchlist = () => {
    tmdbGrid.replaceChildren();
    tmdbTitles.forEach((title) => {
      const card = document.createElement('article');
      card.className = 'tmdb-watchlist-card';
      const poster = createTitlePreviewTrigger(
        title,
        () => openTitlePreview(title),
        'tmdb-watchlist-preview-trigger',
      );
      const info = document.createElement('div');
      info.className = 'tmdb-watchlist-info';
      const heading = document.createElement('button');
      heading.className = 'title-preview-heading-trigger';
      heading.type = 'button';
      heading.textContent = title.title;
      heading.addEventListener('click', () => openTitlePreview(title));
      const metadata = document.createElement('p');
      metadata.textContent = [
        title.type === 'series' ? 'Series' : 'Movie',
        title.release_year,
        title.genre,
      ].filter(Boolean).join(' · ');
      info.append(heading, metadata);
      card.append(poster, info);
      tmdbGrid.append(card);
    });
    tmdbLoadMore.hidden = tmdbPage >= tmdbTotalPages;
    tmdbLoadMore.disabled = isLoadingTMDBPage;
    tmdbLoadMore.textContent = isLoadingTMDBPage ? 'Loading...' : 'Load more from TMDB';
  };

  const loadTMDBWatchlistPage = async (page, append = false) => {
    if (!currentSession || isLoadingTMDBPage) {
      return;
    }
    isLoadingTMDBPage = true;
    renderTMDBWatchlist();
    setTMDBWatchlistStatus(page === 1 ? 'Loading your TMDB Watchlist...' : 'Loading more TMDB titles...');
    try {
      const result = await invokeTMDBAction(
        { action: 'tmdb_watchlist', page },
        currentSession.access_token,
      );
      if (
        !Array.isArray(result.results) ||
        !Number.isSafeInteger(result.totalPages) ||
        result.totalPages < 1
      ) {
        throw new Error('TMDB returned an unexpected watchlist response.');
      }
      tmdbTitles = append ? [...tmdbTitles, ...result.results] : result.results;
      tmdbPage = page;
      tmdbTotalPages = result.totalPages;
      setTMDBWatchlistStatus(tmdbTitles.length ? '' : 'Your TMDB Watchlist is empty.');
    } catch (error) {
      console.error('Could not load TMDB Watchlist:', error);
      setTMDBWatchlistStatus(error.message, true);
    } finally {
      isLoadingTMDBPage = false;
      renderTMDBWatchlist();
    }
  };

  const loadTMDBWatchlist = async () => {
    if (!currentSession) {
      const signInLink = document.createElement('a');
      signInLink.href = 'auth.html?returnTo=watchlist.html';
      signInLink.textContent = 'Sign in';
      tmdbStatus.replaceChildren('Sign in to connect a TMDB account. ', signInLink);
      tmdbStatus.hidden = false;
      tmdbLoadMore.hidden = true;
      return;
    }

    try {
      const connection = await invokeTMDBAction(
        { action: 'tmdb_connection_status' },
        currentSession.access_token,
      );
      if (!connection.connected) {
        const accountLink = document.createElement('a');
        accountLink.href = 'auth.html';
        accountLink.textContent = 'Connect your TMDB account in Account settings';
        setTMDBWatchlistStatus('');
        tmdbStatus.append(accountLink, ' to view its Watchlist here.');
        tmdbStatus.hidden = false;
        tmdbLoadMore.hidden = true;
        return;
      }
      tmdbAccount.textContent = connection.username ? `Connected as ${connection.username}` : 'Connected';
      await loadTMDBWatchlistPage(1);
    } catch (error) {
      console.error('Could not check TMDB connection:', error);
      setTMDBWatchlistStatus(error.message, true);
    }
  };

  tmdbLoadMore.addEventListener('click', () => {
    if (tmdbPage < tmdbTotalPages) {
      loadTMDBWatchlistPage(tmdbPage + 1, true);
    }
  });

  const changeStatus = async (title, newStatus, select = null) => {
    const previous = columnKey(title);
    if (newStatus === previous) {
      return true;
    }

    if (select) {
      select.disabled = true;
    }
    const { error } = await db
      .from('user_tmdb_titles')
      .update({ status: newStatus })
      .eq('id', title.id);

    if (error) {
      console.error('Could not change status:', error);
      if (select) {
        select.value = previous;
        select.disabled = false;
      }
      setStatus(`Could not change status: ${error.message}`, true);
      return false;
    }

    title.status = newStatus;
    renderWatchlist();
    return true;
  };

  const createCard = (title) => {
    const card = document.createElement('article');
    card.className = 'title-card watchlist-card';

    const main = document.createElement('div');
    main.className = 'title-main';
    main.append(createTitlePreviewTrigger(
      title,
      () => openTitlePreview(title, {
        status: title.status,
        statusLabel: STATUS_LABELS[columnKey(title)],
        onStatusChange: (newStatus) => changeStatus(title, newStatus),
      }),
      'watchlist-preview-trigger',
    ));

    const info = document.createElement('div');
    info.className = 'title-info';
    const headingButton = document.createElement('button');
    headingButton.className = 'title-preview-heading-trigger';
    headingButton.type = 'button';
    headingButton.textContent = title.title;
    headingButton.addEventListener('click', () => openTitlePreview(title, {
      status: title.status,
      statusLabel: STATUS_LABELS[columnKey(title)],
      onStatusChange: (newStatus) => changeStatus(title, newStatus),
    }));
    info.append(headingButton);

    const metadata = [title.type, title.genre, title.release_year, title.runtime_minutes && `${title.runtime_minutes} min`]
      .filter(Boolean);
    if (metadata.length) {
      const meta = document.createElement('p');
      meta.className = 'title-meta';
      meta.textContent = metadata.join(' · ');
      info.append(meta);
    }

    const footer = document.createElement('div');
    footer.className = 'title-foot watchlist-status-control';

    const label = document.createElement('span');
    label.className = 'status-label';
    label.textContent = STATUS_LABELS[columnKey(title)];

    const select = document.createElement('select');
    select.className = 'watchlist-status-select';
    select.setAttribute('aria-label', `Change status for ${title.title}`);
    Object.entries(STATUS_LABELS).forEach(([value, text]) => {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      select.append(option);
    });
    select.value = columnKey(title);
    select.addEventListener('change', () => changeStatus(title, select.value, select));

    footer.append(label, select);
    info.append(footer);

    main.append(info);
    card.append(main);
    return card;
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

    const totals = { plan_to_watch: 0, watching: 0, completed: 0 };
    const matches = { plan_to_watch: [], watching: [], completed: [] };

    Object.values(columns).forEach(({ list }) => list.replaceChildren());
    savedTitles.forEach((title) => {
      totals[columnKey(title)] += 1;
    });
    filtered.forEach((title) => {
      matches[columnKey(title)].push(title);
    });

    Object.entries(columns).forEach(([key, column]) => {
      const section = column.list.closest('.column');
      section.style.display = focusStatus && key !== focusStatus ? 'none' : '';

      const visible = focusStatus ? matches[key] : matches[key].slice(0, PREVIEW_LIMIT);
      visible.forEach((title) => column.list.append(createCard(title)));

      column.badge.textContent = String(totals[key]);
      column.shown.textContent = String(visible.length);
      column.total.textContent = String(matches[key].length);

      const viewAll = section.querySelector('.column-foot a');
      if (viewAll) {
        viewAll.href = `watchlist.html?status=${key}`;
        viewAll.style.display = !focusStatus && matches[key].length > PREVIEW_LIMIT ? '' : 'none';
      }
    });

    collectionCount.textContent = String(savedTitles.length);

    if (savedTitles.length === 0) {
      setStatus('Your watchlist is empty. Search Explore and add titles to get started.');
    } else if (filtered.length === 0) {
      setStatus('No titles match your filters.');
    } else if (focusStatus && matches[focusStatus].length === 0) {
      setStatus('No titles in this list yet.');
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
      currentSession = null;
      await loadTMDBWatchlist();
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

    currentSession = sessionData.session;
    const { data, error } = await db
      .from('user_tmdb_titles')
      .select('id, tmdb_id, title, type, genre, release_year, runtime_minutes, rating, description, poster_url, status, created_at')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Could not load your watchlist: ${error.message}`);
    }

    savedTitles = data || [];
    renderWatchlist();
    await loadTMDBWatchlist();
  };

  searchInput.addEventListener('input', renderWatchlist);
  typeSelect.addEventListener('change', renderWatchlist);
  sortSelect.addEventListener('change', renderWatchlist);
  loadWatchlist().catch((error) => {
    console.error('Could not load your watchlist:', error);
    setStatus(error.message, true);
  });
}

const historyRows = document.querySelector('#history-rows');

if (historyRows) {
  const searchInput = document.querySelector('#history-search');
  const typeFilter = document.querySelector('#history-type-filter');
  const ratingFilter = document.querySelector('#history-rating-filter');
  const monthFilter = document.querySelector('#history-month-filter');
  const sortSelect = document.querySelector('#history-sort');
  const status = document.querySelector('#history-status');
  const completedCount = document.querySelector('#stat-completed');
  const typeBreakdown = document.querySelector('#stat-split');
  const averageRating = document.querySelector('#stat-average');
  const monthTitle = document.querySelector('#stat-month-title');
  const monthCount = document.querySelector('#stat-month-count');
  const monthLabel = document.querySelector('#stat-month-label');
  const showingCount = document.querySelector('#history-showing-count');
  const totalCount = document.querySelector('#history-total-count');
  let completedTitles = [];
  let currentUserId = null;
  let monthFilterInitialized = false;

  const setStatus = (message, isError = false) => {
    status.textContent = message;
    status.className = isError ? 'explore-status explore-status--error' : 'explore-status';
    status.setAttribute('role', isError ? 'alert' : 'status');
    status.hidden = !message;
  };

  const getMonthKey = (dateValue) => {
    const date = new Date(dateValue);
    if (Number.isNaN(date.getTime())) {
      return null;
    }
    return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
  };

  const formatMonth = (monthKey) => {
    const [year, month] = monthKey.split('-').map(Number);
    return new Date(year, month - 1, 1).toLocaleDateString(undefined, {
      month: 'long',
      year: 'numeric',
    });
  };

  const formatCompletedDate = (dateValue) => {
    if (!dateValue) {
      return 'Date unavailable';
    }
    const date = new Date(dateValue);
    return Number.isNaN(date.getTime())
      ? 'Date unavailable'
      : date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
  };

  const renderRating = (title) => {
    const cell = document.createElement('td');
    const ratingValue = title.personal_rating === null || title.personal_rating === undefined
      ? null
      : Number(title.personal_rating);
    const rating = Number.isFinite(ratingValue) ? ratingValue : null;
    const display = document.createElement('div');
    display.className = 'history-rating';

    const stars = document.createElement('span');
    stars.className = 'rating-stars';
    stars.setAttribute('aria-hidden', 'true');
    for (let index = 1; index <= 5; index += 1) {
      const star = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      star.classList.add('icon');
      const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
      use.setAttribute('href', rating !== null && index <= Math.round(rating) ? '#i-star' : '#i-star-empty');
      star.append(use);
      stars.append(star);
    }

    const score = document.createElement('span');
    score.className = 'rating-score';
    score.setAttribute('aria-label', rating === null ? 'Unrated' : `${rating.toFixed(1)} out of 5`);
    const scoreValue = document.createElement('strong');
    scoreValue.textContent = rating === null ? '—' : rating.toFixed(1);
    const scoreScale = document.createElement('small');
    scoreScale.textContent = '/ 5';
    score.append(scoreValue, scoreScale);

    const editButton = document.createElement('button');
    editButton.className = 'icon-btn history-rating-edit';
    editButton.type = 'button';
    editButton.setAttribute('aria-label', `Edit rating for ${title.title}`);
    const editIcon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    editIcon.classList.add('icon');
    const editUse = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    editUse.setAttribute('href', '#i-pencil');
    editIcon.append(editUse);
    editButton.append(editIcon);
    display.append(stars, score, editButton);

    const editor = document.createElement('form');
    editor.className = 'history-rating-editor';
    editor.hidden = true;
    const input = document.createElement('input');
    input.type = 'number';
    input.min = '0';
    input.max = '5';
    input.step = '0.1';
    input.value = rating === null ? '' : String(rating);
    input.setAttribute('aria-label', `Personal rating for ${title.title}, from 0 to 5`);
    const saveButton = document.createElement('button');
    saveButton.className = 'history-rating-save';
    saveButton.type = 'submit';
    saveButton.textContent = 'Save';
    const cancelButton = document.createElement('button');
    cancelButton.className = 'history-rating-cancel';
    cancelButton.type = 'button';
    cancelButton.textContent = 'Cancel';
    editor.append(input, saveButton, cancelButton);

    editButton.addEventListener('click', () => {
      display.hidden = true;
      editor.hidden = false;
      input.focus();
    });
    cancelButton.addEventListener('click', () => {
      display.hidden = false;
      editor.hidden = true;
    });
    editor.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (!input.checkValidity()) {
        input.reportValidity();
        return;
      }

      const updatedRating = input.value === '' ? null : Number(input.value);
      input.disabled = true;
      saveButton.disabled = true;
      cancelButton.disabled = true;
      saveButton.textContent = 'Saving...';
      try {
        const { data, error } = await db
          .from('user_tmdb_titles')
          .update({ personal_rating: updatedRating })
          .eq('id', title.id)
          .eq('user_id', currentUserId)
          .eq('status', 'completed')
          .select('personal_rating')
          .single();

        if (error) {
          throw error;
        }

        title.personal_rating = data.personal_rating;
        renderHistory();
        setStatus(`Rating saved for ${title.title}.`);
      } catch (error) {
        console.error('Could not update personal rating:', error);
        setStatus(`Could not save the rating: ${error.message}`, true);
      } finally {
        input.disabled = false;
        saveButton.disabled = false;
        cancelButton.disabled = false;
        saveButton.textContent = 'Save';
      }
    });

    cell.append(display, editor);
    return cell;
  };

  const renderTitleRow = (title) => {
    const row = document.createElement('tr');
    const titleCell = document.createElement('td');
    const titleLayout = document.createElement('div');
    titleLayout.className = 'title-row';
    titleLayout.append(createTitlePreviewTrigger(
      title,
      () => openTitlePreview(title, {
        status: 'completed',
        statusLabel: 'Completed',
        onStatusChange: (newStatus) => changeHistoryStatus(title, newStatus),
      }),
      'history-preview-trigger',
    ));

    const titleInfo = document.createElement('div');
    const heading = document.createElement('button');
    heading.className = 'title-preview-heading-trigger row-title';
    heading.type = 'button';
    heading.textContent = title.title;
    heading.addEventListener('click', () => openTitlePreview(title, {
      status: 'completed',
      statusLabel: 'Completed',
      onStatusChange: (newStatus) => changeHistoryStatus(title, newStatus),
    }));
    const metadata = [title.release_year, title.genre, title.runtime_minutes !== null && title.runtime_minutes !== undefined
      ? `${title.runtime_minutes} min`
      : null].filter(Boolean);
    const meta = document.createElement('p');
    meta.className = 'row-meta';
    meta.textContent = metadata.join(' · ') || 'Details unavailable';
    titleInfo.append(heading, meta);
    titleLayout.append(titleInfo);
    titleCell.append(titleLayout);

    const typeCell = document.createElement('td');
    const typeBadge = document.createElement('span');
    typeBadge.className = `tag history-type-tag history-type-tag--${title.type}`;
    typeBadge.textContent = title.type === 'series' ? 'Series' : 'Movie';
    typeCell.append(typeBadge);

    const dateCell = document.createElement('td');
    dateCell.textContent = formatCompletedDate(title.completed_at);

    row.append(titleCell, typeCell, dateCell, renderRating(title));
    return row;
  };

  const changeHistoryStatus = async (title, newStatus) => {
    if (newStatus === 'completed') {
      return true;
    }

    const { error } = await db
      .from('user_tmdb_titles')
      .update({ status: newStatus })
      .eq('id', title.id)
      .eq('user_id', currentUserId)
      .eq('status', 'completed');
    if (error) {
      console.error('Could not change completed title status:', error);
      setStatus(`Could not change status: ${error.message}`, true);
      return false;
    }

    completedTitles = completedTitles.filter((item) => item.id !== title.id);
    renderHistory();
    setStatus(`${title.title} was removed from Watch History.`);
    return true;
  };

  const renderHistory = () => {
    const query = searchInput.value.trim().toLocaleLowerCase();
    const selectedType = typeFilter.value;
    const selectedRating = ratingFilter.value;
    const selectedMonth = monthFilter.value;
    const sort = sortSelect.value;
    const visibleTitles = completedTitles.filter((title) => {
      const matchesQuery = `${title.title} ${title.genre || ''}`.toLocaleLowerCase().includes(query);
      const matchesType = selectedType === 'all' || title.type === selectedType;
      const hasRating = title.personal_rating !== null && title.personal_rating !== undefined;
      const matchesRating = selectedRating === 'all' ||
        (selectedRating === 'rated' && hasRating) ||
        (selectedRating === 'unrated' && !hasRating);
      const titleMonth = title.completed_at && getMonthKey(title.completed_at);
      const matchesMonth = selectedMonth === 'all' || titleMonth === selectedMonth;
      return matchesQuery && matchesType && matchesRating && matchesMonth;
    });

    visibleTitles.sort((a, b) => {
      if (sort === 'title') {
        return a.title.localeCompare(b.title);
      }
      if (sort === 'rating') {
        const ratingA = a.personal_rating === null ? -1 : Number(a.personal_rating);
        const ratingB = b.personal_rating === null ? -1 : Number(b.personal_rating);
        return ratingB - ratingA || new Date(b.completed_at).getTime() - new Date(a.completed_at).getTime();
      }
      const dateA = new Date(a.completed_at).getTime();
      const dateB = new Date(b.completed_at).getTime();
      return sort === 'oldest' ? dateA - dateB : dateB - dateA;
    });

    const movieCount = completedTitles.filter((title) => title.type === 'movie').length;
    const seriesCount = completedTitles.filter((title) => title.type === 'series').length;
    completedCount.textContent = String(completedTitles.length);
    typeBreakdown.textContent = `${movieCount} movies · ${seriesCount} series`;
    const ratings = completedTitles
      .filter((title) => title.personal_rating !== null && title.personal_rating !== undefined)
      .map((title) => Number(title.personal_rating))
      .filter(Number.isFinite);
    const average = ratings.length
      ? ratings.reduce((sum, rating) => sum + rating, 0) / ratings.length
      : null;
    averageRating.textContent = average === null ? '—' : average.toFixed(1);

    const currentMonth = getMonthKey(new Date());
    const summaryMonth = selectedMonth === 'all' ? currentMonth : selectedMonth;
    monthTitle.textContent = summaryMonth === currentMonth ? 'Finished this month' : 'Finished in';
    monthCount.textContent = String(completedTitles.filter(
      (title) => title.completed_at && getMonthKey(title.completed_at) === summaryMonth,
    ).length);
    monthLabel.textContent = formatMonth(summaryMonth);

    const rows = document.createDocumentFragment();
    visibleTitles.forEach((title) => rows.append(renderTitleRow(title)));
    historyRows.replaceChildren(rows);
    showingCount.textContent = String(visibleTitles.length);
    totalCount.textContent = String(completedTitles.length);

    if (completedTitles.length === 0) {
      setStatus('No completed titles yet. Mark a title as completed in your Watchlist to see it here.');
    } else if (visibleTitles.length === 0) {
      setStatus('No completed titles match these filters.');
    } else {
      setStatus('');
    }
  };

  const updateMonthOptions = () => {
    const selectedMonth = monthFilter.value;
    const currentMonth = getMonthKey(new Date());
    const months = new Set([currentMonth]);
    completedTitles.forEach((title) => {
      const month = title.completed_at && getMonthKey(title.completed_at);
      if (month) {
        months.add(month);
      }
    });

    monthFilter.replaceChildren();
    const allMonths = document.createElement('option');
    allMonths.value = 'all';
    allMonths.textContent = 'All months';
    monthFilter.append(allMonths);
    [...months].sort((a, b) => b.localeCompare(a)).forEach((month) => {
      const option = document.createElement('option');
      option.value = month;
      option.textContent = formatMonth(month);
      monthFilter.append(option);
    });

    if (!monthFilterInitialized) {
      monthFilter.value = 'all';
      monthFilterInitialized = true;
    } else if (selectedMonth === 'all' || months.has(selectedMonth)) {
      monthFilter.value = selectedMonth;
    } else {
      monthFilter.value = currentMonth;
    }
  };

  const loadHistory = async () => {
    setStatus('Loading completed titles...');
    const { data: sessionData, error: sessionError } = await db.auth.getSession();
    if (sessionError) {
      throw new Error(`Could not check your sign-in: ${sessionError.message}`);
    }
    if (!sessionData.session) {
      setStatus('');
      const signInLink = document.createElement('a');
      signInLink.href = 'auth.html?returnTo=history.html';
      signInLink.textContent = 'Sign in';
      status.append('Sign in to view your watch history. ', signInLink);
      status.hidden = false;
      return;
    }

    currentUserId = sessionData.session.user.id;
    const { data, error } = await db
      .from('user_tmdb_titles')
      .select('id, tmdb_id, title, type, genre, release_year, runtime_minutes, poster_url, personal_rating, completed_at')
      .eq('user_id', currentUserId)
      .eq('status', 'completed')
      .order('completed_at', { ascending: false });

    if (error) {
      throw new Error(`Could not load your watch history: ${error.message}`);
    }

    completedTitles = data || [];
    updateMonthOptions();
    renderHistory();
  };

  searchInput.addEventListener('input', renderHistory);
  typeFilter.addEventListener('change', renderHistory);
  ratingFilter.addEventListener('change', renderHistory);
  monthFilter.addEventListener('change', renderHistory);
  sortSelect.addEventListener('change', renderHistory);
  loadHistory().catch((error) => {
    console.error('Could not load your watch history:', error);
    setStatus(error.message, true);
  });
}

const dashboardTotal = document.querySelector('#stat-total');

if (dashboardTotal) {
  const monthStat = document.querySelector('#stat-month');
  const monthDiff = document.querySelector('#stat-month-diff');
  const ratingStat = document.querySelector('#stat-rating');
  const ratedStat = document.querySelector('#stat-rated');
  const starIcons = document.querySelectorAll('.stars .icon');
  const watchingCount = document.querySelector('#watching-count');
  const watchingList = document.querySelector('#currently-watching');
  const recentList = document.querySelector('#recently-added');
  const countPlan = document.querySelector('#count-plan');
  const countWatching = document.querySelector('#count-watching');
  const countDone = document.querySelector('#count-done');
  const segPlan = document.querySelector('.glance-bar .seg--plan');
  const segWatching = document.querySelector('.glance-bar .seg--watching');
  const segDone = document.querySelector('.glance-bar .seg--done');

  const STATUS_LABELS = {
    plan_to_watch: 'Plan to Watch',
    watching: 'Watching',
    completed: 'Completed',
  };

  // The "Add title" button takes you to Explore, where titles are added.
  const addButton = document.querySelector('.page-head .btn-primary');
  if (addButton) {
    addButton.addEventListener('click', () => window.location.assign('explore.html'));
  }

  const setText = (element, value) => {
    element.textContent = String(value);
  };

  // Show dashes while loading so the old sample numbers never flash.
  const showLoading = () => {
    [dashboardTotal, monthStat, ratingStat, ratedStat, watchingCount, countPlan, countWatching, countDone]
      .forEach((element) => setText(element, '-'));
    setText(monthDiff, 'Loading...');
  };

  const showMessage = (container, message, linkText, linkHref) => {
    container.replaceChildren();
    const text = document.createElement('p');
    text.className = 'subtle';
    text.textContent = message;
    if (linkText) {
      text.append(' ');
      const link = document.createElement('a');
      link.className = 'link-accent';
      link.href = linkHref;
      link.textContent = linkText;
      text.append(link);
    }
    container.append(text);
  };

  const makePoster = (title, className) => {
    if (title.poster_url) {
      const img = document.createElement('img');
      img.className = className;
      img.src = title.poster_url;
      img.alt = `${title.title} poster`;
      img.loading = 'lazy';
      return img;
    }
    const fallback = document.createElement('div');
    fallback.className = `${className} poster-fallback`;
    fallback.textContent = title.title.charAt(0).toUpperCase();
    return fallback;
  };

  const renderWatching = (rows) => {
    watchingList.replaceChildren();
    if (rows.length === 0) {
      showMessage(
        watchingList,
        'Nothing in progress yet. Move a title to Currently Watching in your',
        'Watchlist',
        'watchlist.html',
      );
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'watch-grid';
    rows.slice(0, 5).forEach((title) => {
      const card = document.createElement('article');
      card.className = 'watch-card';
      card.append(makePoster(title, 'watch-poster'));

      const info = document.createElement('div');
      info.className = 'watch-info';
      const heading = document.createElement('h3');
      heading.textContent = title.title;
      const meta = document.createElement('p');
      meta.className = 'subtle';
      meta.textContent = [title.type, title.genre].filter(Boolean).join(' · ');
      info.append(heading, meta);

      card.append(info);
      grid.append(card);
    });
    watchingList.append(grid);
  };

  const renderRecent = (rows) => {
    recentList.replaceChildren();
    if (rows.length === 0) {
      showMessage(recentList, 'No titles yet. Find something in', 'Explore', 'explore.html');
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'recent-grid';
    rows.slice(0, 10).forEach((title) => {
      const card = document.createElement('article');
      card.className = 'recent-card';

      const posterWrap = document.createElement('div');
      posterWrap.className = 'recent-poster-wrap';
      posterWrap.append(makePoster(title, 'recent-poster'));
      const chip = document.createElement('span');
      chip.className = 'recent-chip';
      chip.textContent = STATUS_LABELS[title.status] || STATUS_LABELS.plan_to_watch;
      posterWrap.append(chip);

      const heading = document.createElement('h3');
      heading.textContent = title.title;
      const meta = document.createElement('p');
      meta.className = 'subtle';
      meta.textContent = [title.release_year, title.type, title.genre].filter(Boolean).join(' · ');

      card.append(posterWrap, heading, meta);
      grid.append(card);
    });
    recentList.append(grid);
  };

  const renderDashboard = (rows) => {
    const byStatus = (status) => rows.filter((row) => row.status === status);
    const plan = byStatus('plan_to_watch');
    const watching = byStatus('watching');
    const completed = byStatus('completed');

    // 1. Totals and the "at a glance" box
    setText(dashboardTotal, rows.length);
    setText(countPlan, plan.length);
    setText(countWatching, watching.length);
    setText(countDone, completed.length);
    setText(watchingCount, watching.length);
    [[segPlan, plan.length], [segWatching, watching.length], [segDone, completed.length]]
      .forEach(([segment, count]) => {
        segment.style.flex = String(count);
        segment.style.display = count ? '' : 'none';
      });

    // 2. Finished this month vs last month (uses updated_at as the finish date)
    const now = new Date();
    const startThisMonth = new Date(now.getFullYear(), now.getMonth(), 1);
    const startLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthName = startLastMonth.toLocaleDateString('en-US', { month: 'long' });
    const finishedThis = completed.filter((row) => new Date(row.updated_at) >= startThisMonth).length;
    const finishedLast = completed.filter((row) => {
      const date = new Date(row.updated_at);
      return date >= startLastMonth && date < startThisMonth;
    }).length;
    const diff = finishedThis - finishedLast;
    setText(monthStat, finishedThis);
    setText(
      monthDiff,
      diff > 0 ? `${diff} more than ${lastMonthName}`
        : diff < 0 ? `${Math.abs(diff)} fewer than ${lastMonthName}`
          : `Same as ${lastMonthName}`,
    );

    // 3. Average rating: TMDB rating (0 to 10) of completed titles, shown out of 5
    const ratings = completed.map((row) => Number(row.rating)).filter((value) => Number.isFinite(value) && value > 0);
    const average = ratings.length ? ratings.reduce((sum, value) => sum + value, 0) / ratings.length / 2 : null;
    setText(ratingStat, average === null ? '-' : average.toFixed(1));
    setText(ratedStat, completed.length);
    const filledStars = average === null ? 0 : Math.round(average);
    starIcons.forEach((icon, index) => {
      icon.style.opacity = index < filledStars ? '1' : '0.25';
    });

    // 4. Cards
    renderWatching(watching.sort((a, b) => new Date(b.updated_at) - new Date(a.updated_at)));
    renderRecent(rows);
  };

  const loadDashboard = async () => {
    showLoading();

    const { data: sessionData, error: sessionError } = await db.auth.getSession();
    if (sessionError) {
      throw new Error(`Could not check your sign-in: ${sessionError.message}`);
    }

    if (!sessionData.session) {
      [dashboardTotal, monthStat, watchingCount, countPlan, countWatching, countDone]
        .forEach((element) => setText(element, 0));
      setText(ratingStat, '-');
      setText(ratedStat, 0);
      setText(monthDiff, 'Sign in to see your stats');
      starIcons.forEach((icon) => { icon.style.opacity = '0.25'; });
      [segPlan, segWatching, segDone].forEach((segment) => { segment.style.display = 'none'; });
      showMessage(watchingList, 'Sign in to see what you are watching.', 'Sign in', 'auth.html?returnTo=index.html');
      showMessage(recentList, 'Sign in to see your recently added titles.', 'Sign in', 'auth.html?returnTo=index.html');
      return;
    }

    const { data, error } = await db
      .from('user_tmdb_titles')
      .select('id, title, type, genre, release_year, rating, poster_url, status, created_at, updated_at')
      .order('created_at', { ascending: false });

    if (error) {
      throw new Error(`Could not load your titles: ${error.message}`);
    }

    renderDashboard(data || []);
  };

  loadDashboard().catch((error) => {
    console.error('Could not load the dashboard:', error);
    setText(monthDiff, 'Could not load');
    showMessage(watchingList, error.message);
    showMessage(recentList, error.message);
  });
}