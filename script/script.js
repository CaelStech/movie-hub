import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

const supabaseUrl = 'https://tjzutvmydgaqohwmxazo.supabase.co';
const supabaseKey = 'sb_publishable_VWDJ_sKWRJrqpXI-rBiMKQ_JGV_EmjV';

const db = createClient(supabaseUrl, supabaseKey);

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

