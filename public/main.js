const app = document.querySelector('#app');
const recipeFallbackImage = '/assets/recipe-reference.png';
const moviePosterFallbacks = {
  'conclave': '/assets/poster-conclave.png',
  'leviticus': '/assets/poster-leviticus.png',
  'saltburn': '/assets/poster-saltburn.png',
  'us': '/assets/poster-us.png',
  'wake up dead man': '/assets/poster-wakeup-deadman.png'
};

const recipeFilters = {
  query: '',
  type: '',
  ingredients: new Set(),
  diets: new Set(),
  tastes: new Set()
};

const loadedMedia = new Map();
let activeMediaType = 'movie';
let routeVersion = 0;
let recipeSearchVersion = 0;
const routeHistory = [getCurrentRoutePath()];

document.querySelectorAll('[data-nav]').forEach((link) => {
  link.addEventListener('click', () => {
    document.querySelectorAll('[data-nav]').forEach((item) => {
      item.removeAttribute('aria-current');
    });
    link.setAttribute('aria-current', 'page');
  });
});

window.addEventListener('hashchange', () => {
  updateRouteHistory();
  renderRoute();
});
document.addEventListener('error', handleImageError, true);
app.addEventListener('click', (event) => {
  const button = event.target.closest('[data-back-fallback]');
  if (button) navigateBack(button.dataset.backFallback);
});
renderRoute();

function getCurrentRoutePath() {
  return window.location.hash.slice(1).split('?')[0] || '/home';
}

function updateRouteHistory() {
  const route = getCurrentRoutePath();
  if (route === routeHistory[routeHistory.length - 1]) return;

  const previousIndex = routeHistory.lastIndexOf(route);
  if (previousIndex >= 0) {
    routeHistory.splice(previousIndex + 1);
  } else {
    routeHistory.push(route);
  }
}

function navigateBack(fallback) {
  if (routeHistory.length > 1) {
    routeHistory.pop();
    window.location.hash = routeHistory[routeHistory.length - 1];
    return;
  }

  routeHistory[0] = fallback;
  window.location.hash = fallback;
}

function renderBackButton(fallback) {
  return `<button class="back-button" type="button" data-back-fallback="${fallback}"><span aria-hidden="true">&larr;</span> Back</button>`;
}

async function renderRoute() {
  const version = ++routeVersion;
  const route = parseRoute();
  setActiveNavigation(route.page);
  app.innerHTML = '<div class="page-state" role="status">Loading…</div>';

  try {
    if (route.page === 'recipes') {
      await renderRecipes(version);
      return;
    }
    if (route.page === 'recipe' && route.id) {
      await renderRecipeDetail(route.id, version);
      return;
    }
    if (route.page === 'movie' && route.id) {
      await renderMovieDetail('movie', route.id, version);
      return;
    }
    if (route.page === 'tv' && route.id) {
      await renderMovieDetail('tv', route.id, version);
      return;
    }
    await renderHome(version);
  } catch (error) {
    if (version !== routeVersion) return;
    console.error('Could not render the requested page:', error);
    app.innerHTML = `<div class="page-state page-state--error" role="alert">${escapeHtml(error.message)}</div>`;
  }
}

function parseRoute() {
  const hash = window.location.hash.slice(1) || '/home';
  const [path] = hash.split('?');
  const segments = path.split('/').filter(Boolean);

  if (segments.length === 0 || segments[0] === 'home') return { page: 'home' };
  if (segments[0] === 'recipes') return { page: 'recipes' };
  if (segments[0] === 'recipe' && /^\d+$/.test(segments[1] || '')) {
    return { page: 'recipe', id: segments[1] };
  }
  if (segments[0] === 'movie' && /^\d+$/.test(segments[1] || '')) {
    return { page: 'movie', id: segments[1] };
  }
  if (segments[0] === 'tv' && /^\d+$/.test(segments[1] || '')) {
    return { page: 'tv', id: segments[1] };
  }
  return { page: 'home' };
}

function setActiveNavigation(page) {
  document.querySelectorAll('[data-nav]').forEach((link) => {
    const isCurrent = page === link.dataset.nav || (page === 'recipe' && link.dataset.nav === 'recipes');
    if (isCurrent) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

async function renderHome(version) {
  app.innerHTML = `
    <section class="home-page" aria-label="Featured recipes">
      <div class="home-showcase" id="home-showcase">
        <div class="recipe-rail" id="home-left-rail"></div>
        <div class="featured-recipe" id="featured-recipe"></div>
        <div class="recipe-rail" id="home-right-rail"></div>
      </div>
      <div class="home-recipe-grid" id="home-recipe-grid"></div>
      <p class="calorie-note" id="calorie-note">Calories are approximate per-serving estimates; when serving counts are missing, the estimate assumes four servings.</p>
    </section>
  `;

  const showcase = document.querySelector('#home-showcase');
  try {
    const data = await requestJson('/api/recipes?number=17');
    if (version !== routeVersion) return;
    const recipes = Array.isArray(data.results) ? data.results : [];
    updateCalorieNote(recipes);
    if (recipes.length === 0) {
      showcase.innerHTML = '<p class="page-state">No recipes were returned. Try the Recipes page to search by name or ingredient.</p>';
      return;
    }

    document.querySelector('#home-left-rail').innerHTML = recipes.slice(1, 4).map((recipe) => renderRecipeCard(recipe, 'compact')).join('');
    document.querySelector('#featured-recipe').innerHTML = renderRecipeCard(recipes[0], 'feature');
    document.querySelector('#home-right-rail').innerHTML = recipes.slice(4, 7).map((recipe) => renderRecipeCard(recipe, 'compact')).join('');
    document.querySelector('#home-recipe-grid').innerHTML = recipes.slice(7).map((recipe) => renderRecipeCard(recipe, 'compact')).join('');
  } catch (error) {
    if (version !== routeVersion) return;
    showcase.innerHTML = `<p class="page-state page-state--error" role="alert">${escapeHtml(error.message)}</p>`;
  }
}

async function renderRecipes(version = routeVersion) {
  app.innerHTML = `
    <section class="explore-page" aria-labelledby="explore-title">
      ${renderBackButton('#/home')}
      <h1 id="explore-title">Explore</h1>
      <p class="calorie-note" id="calorie-note">Calories are approximate per-serving estimates; when serving counts are missing, the estimate assumes four servings.</p>
      <form class="recipe-search" id="recipe-search">
        <label class="visually-hidden" for="recipe-query">Search recipes</label>
        <input id="recipe-query" name="query" type="search" placeholder="Search recipe names or ingredients">
        <button type="submit" aria-label="Search">
          <img src="/assets/search-icon.svg" alt="" width="130" height="130">
        </button>
      </form>
      <div class="taste-tags" aria-label="Recipe preferences">
        <button type="button" class="taste-tag" data-taste="sweet" aria-pressed="${recipeFilters.tastes.has('sweet')}">Sweet</button>
        <button type="button" class="taste-tag" data-taste="spicy" aria-pressed="${recipeFilters.tastes.has('spicy')}">Spicy</button>
        <button type="button" class="taste-tag" data-diet="gluten free" aria-pressed="${recipeFilters.diets.has('gluten free')}">Gluten-free</button>
        <button type="button" class="taste-tag" data-diet="vegan" aria-pressed="${recipeFilters.diets.has('vegan')}">Vegan</button>
      </div>
    </section>
    <section class="trending-page" id="recipe-results-section" aria-labelledby="trending-title">
      <h2 id="trending-title">Recipe Results</h2>
      <div class="recipe-layout">
        <aside class="filters" aria-labelledby="filters-title">
          <h3 id="filters-title">Filters</h3>
          <fieldset>
            <legend>Category</legend>
            ${renderRadioOption('type', '', 'All')}
            ${renderRadioOption('type', 'breakfast', 'Breakfast')}
            ${renderRadioOption('type', 'beef', 'Beef')}
            ${renderRadioOption('type', 'chicken', 'Chicken')}
            ${renderRadioOption('type', 'dessert', 'Dessert')}
            ${renderRadioOption('type', 'pasta', 'Pasta')}
            ${renderRadioOption('type', 'seafood', 'Seafood')}
            ${renderRadioOption('type', 'side', 'Side')}
            ${renderRadioOption('type', 'starter', 'Starter')}
            ${renderRadioOption('type', 'vegan', 'Vegan')}
            ${renderRadioOption('type', 'vegetarian', 'Vegetarian')}
          </fieldset>
          <fieldset>
            <legend>Ingredients</legend>
            ${renderCheckOption('chicken', 'Chicken')}
            ${renderCheckOption('beef', 'Beef')}
            ${renderCheckOption('pork', 'Pork')}
            ${renderCheckOption('shrimp', 'Shrimp')}
            ${renderCheckOption('egg', 'Egg')}
            ${renderCheckOption('tofu', 'Tofu')}
            ${renderCheckOption('chickpeas', 'Chickpeas')}
          </fieldset>
          <button type="button" class="filter-reset" id="reset-filters">Reset filters</button>
        </aside>
        <div class="recipe-results">
          <p class="results-count" id="results-count" aria-live="polite"></p>
          <div class="recipe-grid" id="recipe-grid" aria-live="polite"></div>
        </div>
      </div>
    </section>
  `;

  bindRecipeFilters(version);
  await loadRecipeGrid(version);
}

function renderRadioOption(name, value, label) {
  const checked = recipeFilters[name] === value ? ' checked' : '';
  return `
    <label class="filter-option">
      <input type="radio" name="${name}" value="${escapeHtml(value)}"${checked}>
      <span>${escapeHtml(label)}</span>
    </label>
  `;
}

function renderCheckOption(value, label) {
  const checked = recipeFilters.ingredients.has(value) ? ' checked' : '';
  return `
    <label class="filter-option">
      <input type="checkbox" name="ingredient" value="${escapeHtml(value)}"${checked}>
      <span>${escapeHtml(label)}</span>
    </label>
  `;
}

function bindRecipeFilters(version) {
  const form = document.querySelector('#recipe-search');
  document.querySelector('#recipe-query').value = recipeFilters.query;
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    recipeFilters.query = document.querySelector('#recipe-query').value.trim();
    loadRecipeGrid(version);
  });

  document.querySelectorAll('[data-taste], [data-diet]').forEach((button) => {
    button.addEventListener('click', () => {
      const group = button.dataset.taste ? recipeFilters.tastes : recipeFilters.diets;
      const value = button.dataset.taste || button.dataset.diet;
      group.has(value) ? group.delete(value) : group.add(value);
      button.setAttribute('aria-pressed', String(group.has(value)));
      loadRecipeGrid(version);
    });
  });

  document.querySelectorAll('input[name="type"]').forEach((input) => {
    input.addEventListener('change', () => {
      recipeFilters[input.name] = input.value;
      loadRecipeGrid(version);
    });
  });

  document.querySelectorAll('input[name="ingredient"]').forEach((input) => {
    input.addEventListener('change', () => {
      input.checked ? recipeFilters.ingredients.add(input.value) : recipeFilters.ingredients.delete(input.value);
      loadRecipeGrid(version);
    });
  });

  document.querySelector('#reset-filters').addEventListener('click', () => {
    recipeFilters.query = '';
    recipeFilters.type = '';
    recipeFilters.ingredients.clear();
    recipeFilters.diets.clear();
    recipeFilters.tastes.clear();
    renderRecipes(version);
  });
}

async function loadRecipeGrid(version = routeVersion) {
  const grid = document.querySelector('#recipe-grid');
  const count = document.querySelector('#results-count');
  if (!grid || !count) return;
  const searchVersion = ++recipeSearchVersion;

  grid.innerHTML = '<p class="page-state" role="status">Finding recipes…</p>';
  count.textContent = '';

  const parameters = new URLSearchParams({ number: '18' });
  if (recipeFilters.query) parameters.set('query', recipeFilters.query);
  if (recipeFilters.tastes.size) parameters.set('taste', [...recipeFilters.tastes].join(','));
  if (recipeFilters.type) parameters.set('type', recipeFilters.type);
  if (recipeFilters.diets.size) parameters.set('diet', [...recipeFilters.diets].join(','));
  if (recipeFilters.ingredients.size) parameters.set('includeIngredients', [...recipeFilters.ingredients].join(','));

  try {
    const data = await requestJson(`/api/recipes?${parameters.toString()}`);
    if (version !== routeVersion || searchVersion !== recipeSearchVersion) return;
    const recipes = Array.isArray(data.results) ? data.results : [];
    updateCalorieNote(recipes);
    count.textContent = recipes.length ? `${recipes.length} recipes` : '';
    grid.innerHTML = recipes.length
      ? recipes.map((recipe) => renderRecipeCard(recipe, 'standard')).join('')
      : '<p class="page-state">No recipes match those filters. Try changing your search.</p>';
  } catch (error) {
    if (version !== routeVersion || searchVersion !== recipeSearchVersion) return;
    grid.innerHTML = `<p class="page-state page-state--error" role="alert">${escapeHtml(error.message)}</p>`;
  }
}

async function renderRecipeDetail(recipeId, version) {
  const recipe = await requestJson(`/api/recipes/${encodeURIComponent(recipeId)}`);
  if (version !== routeVersion) return;
  const steps = getRecipeSteps(recipe);
  const ingredients = Array.isArray(recipe.extendedIngredients) ? recipe.extendedIngredients.slice(0, 4) : [];

  app.innerHTML = `
    <article class="recipe-detail-page">
      ${renderBackButton('#/recipes')}
      <section class="recipe-overview">
        <div class="recipe-intro">
          <h1>${escapeHtml(recipe.title || 'Recipe')}</h1>
          <p>${escapeHtml(summaryText(recipe.summary) || 'No recipe description is available.')}</p>
        </div>
        <section class="ingredients" aria-labelledby="ingredients-title">
          <h2 id="ingredients-title">Ingredients:</h2>
          <div class="ingredient-grid">
            ${ingredients.length ? ingredients.map(renderIngredient).join('') : '<p class="section-message">Ingredient details are not available.</p>'}
          </div>
        </section>
      </section>
      <hr class="section-rule">
      <section class="watch-section" aria-label="Films and TV shows">
        <div class="media-tabs" role="tablist" aria-label="Related media">
          <button class="media-tab is-active" id="movies-tab" type="button" role="tab" aria-selected="true" data-media="movie">Films</button>
          <button class="media-tab" id="shows-tab" type="button" role="tab" aria-selected="false" data-media="tv">TV Shows</button>
        </div>
        <p class="media-pairing" id="media-pairing">Finding a pairing…</p>
        <div class="media-grid" id="media-grid" role="tabpanel" aria-labelledby="movies-tab"></div>
      </section>
      <hr class="section-rule">
      <section class="preparation-section" aria-labelledby="preparation-title">
        <div class="preparation-summary">
          <img class="preparation-image" src="${escapeHtml(recipeImage(recipe))}" alt="${escapeHtml(recipe.title || 'Prepared dish')}" data-fallback="${recipeFallbackImage}">
          <dl class="recipe-stats">
            <div><dt>Total Time</dt><dd>${formatMinutes(recipe.readyInMinutes)}</dd></div>
            <div><dt>Prep Time</dt><dd>${formatMinutes(recipe.preparationMinutes)}</dd></div>
            <div><dt>Cook Time</dt><dd>${formatMinutes(recipe.cookingMinutes)}</dd></div>
            <div><dt>Estimated Calories</dt><dd>${formatCalories(recipe)}</dd></div>
            <div><dt>Yield</dt><dd>${recipe.servings
              ? `${recipe.servingsEstimated ? 'About ' : ''}${escapeHtml(recipe.servings)} servings`
              : 'Not listed'}</dd></div>
          </dl>
        </div>
        <div class="preparation-steps">
          <h2 id="preparation-title">Preparation</h2>
          ${steps.length
            ? `<ol>${steps.map((step, index) => `<li><h3>Step ${index + 1}</h3><p>${escapeHtml(step)}</p></li>`).join('')}</ol>`
            : '<p class="section-message">Preparation steps are not available for this recipe.</p>'}
        </div>
        <p class="calorie-note" id="calorie-note"></p>
      </section>
      <section class="similar-section" aria-labelledby="similar-title">
        <h2 id="similar-title">Similar Recipes</h2>
        <div class="similar-grid" id="similar-grid"><p class="page-state" role="status">Loading similar recipes…</p></div>
      </section>
    </article>
  `;

  updateCalorieNote([recipe]);
  activeMediaType = 'movie';
  loadedMedia.clear();
  bindMediaTabs(version, recipe);
  loadMediaGrid('movie', version, recipe);
  loadSimilarRecipes(recipeId, version);
}

function renderIngredient(ingredient) {
  const name = ingredient.name || ingredient.originalName || ingredient.original || 'Ingredient';
  const fallback = ingredientFallback(name);
  const image = ingredientImage(ingredient) || fallback || '';
  const imageMarkup = image
    ? `<img src="${escapeHtml(image)}" alt="" loading="lazy" data-fallback="${escapeHtml(fallback || '')}">`
    : '<span class="ingredient-placeholder" aria-hidden="true"></span>';
  return `
    <div class="ingredient-card">
      ${imageMarkup}
      <p>${escapeHtml(ingredient.original || ingredient.originalName || name)}</p>
    </div>
  `;
}

function ingredientFallback(name) {
  const normalized = name.toLowerCase();
  if (normalized.includes('egg')) return '/assets/ingredient-egg.png';
  if (normalized.includes('ramen') || normalized.includes('noodle')) return '/assets/ingredient-ramen.png';
  if (normalized.includes('cucumber')) return '/assets/ingredient-cucumber.png';
  if (normalized.includes('dumpling')) return '/assets/ingredient-dumplings.png';
  return '';
}

function ingredientImage(ingredient) {
  if (ingredient.image) return safeHttpsImage(ingredient.image);
  const name = ingredient.name || ingredient.originalName || ingredient.original || '';
  const imageName = name.trim().replace(/\s+/g, '_');
  return /^[\w.-]+$/.test(imageName)
    ? `https://www.themealdb.com/images/ingredients/${encodeURIComponent(imageName)}.png`
    : '';
}

function getRecipeSteps(recipe) {
  const steps = recipe.analyzedInstructions?.flatMap((instruction) => instruction.steps || []) || [];
  if (steps.length) return steps.map((step) => step.step).filter(Boolean);
  return summaryText(recipe.instructions).split(/(?<=[.!?])\s+/).filter(Boolean);
}

async function loadSimilarRecipes(recipeId, version) {
  const container = document.querySelector('#similar-grid');
  if (!container) return;

  try {
    const recipes = await requestJson(`/api/recipes/${encodeURIComponent(recipeId)}/similar`);
    if (version !== routeVersion) return;
    container.innerHTML = Array.isArray(recipes) && recipes.length
      ? recipes.slice(0, 3).map((recipe) => renderRecipeCard(recipe, 'standard')).join('')
      : '<p class="section-message">No similar recipes were found.</p>';
  } catch (error) {
    if (version !== routeVersion) return;
    container.innerHTML = `<p class="section-message section-message--error" role="alert">${escapeHtml(error.message)}</p>`;
  }
}

function bindMediaTabs(version, recipe) {
  document.querySelectorAll('[data-media]').forEach((button) => {
    button.addEventListener('click', () => {
      activeMediaType = button.dataset.media;
      document.querySelectorAll('[data-media]').forEach((tab) => {
        const selected = tab === button;
        tab.classList.toggle('is-active', selected);
        tab.setAttribute('aria-selected', String(selected));
      });
      const panel = document.querySelector('#media-grid');
      panel.setAttribute('aria-labelledby', button.id);
      loadMediaGrid(activeMediaType, version, recipe);
    });
  });
}

async function loadMediaGrid(mediaType, version, recipe) {
  const container = document.querySelector('#media-grid');
  if (!container || version !== routeVersion) return;
  const genres = getRecipeGenres(recipe);
  const cacheKey = `${mediaType}:${genres.join(',')}`;
  if (loadedMedia.has(cacheKey)) {
    container.innerHTML = loadedMedia.get(cacheKey);
    updatePairingLabel(genres);
    return;
  }

  container.innerHTML = '<p class="page-state" role="status">Loading recommendations…</p>';
  try {
    const parameters = new URLSearchParams({ type: mediaType, genre: genres.join(',') });
    const data = await requestJson(`/api/movies?${parameters.toString()}`);
    if (version !== routeVersion) return;
    const results = Array.isArray(data.results) ? data.results.slice(0, 5) : [];
    const cards = results.map((item) => renderMediaCard(item, mediaType)).join('');
    const markup = cards || '<p class="section-message">No recommendations are available.</p>';
    loadedMedia.set(cacheKey, markup);
    if (activeMediaType === mediaType) {
      container.innerHTML = markup;
      updatePairingLabel(genres);
    }
  } catch (error) {
    if (version === routeVersion && activeMediaType === mediaType) {
      container.innerHTML = `<p class="page-state page-state--error" role="alert">${escapeHtml(error.message)}</p>`;
    }
  }
}

function renderMediaCard(item, mediaType) {
  const title = item.title || item.name || 'Untitled';
  const href = mediaType === 'tv' ? `#/tv/${item.id}` : `#/movie/${item.id}`;
  const poster = tmdbImage(item.poster_path) || moviePosterFallback(title);
  const imageMarkup = poster
    ? `<img src="${escapeHtml(poster)}" alt="Poster for ${escapeHtml(title)}" loading="lazy">`
    : `<span class="poster-placeholder" aria-hidden="true">${escapeHtml(title.charAt(0))}</span>`;
  const year = (item.release_date || item.first_air_date || '').slice(0, 4);

  return `
    <a class="media-card" href="${href}">
      <div class="media-card__poster">${imageMarkup}</div>
      <span class="media-card__title">${escapeHtml(title)}</span>
      ${year ? `<span class="media-card__year">${escapeHtml(year)}</span>` : ''}
    </a>
  `;
}

async function renderMovieDetail(mediaType, mediaId, version) {
  const movie = await requestJson(`/api/movies/${encodeURIComponent(mediaType)}/${encodeURIComponent(mediaId)}`);
  if (version !== routeVersion) return;
  const title = movie.title || movie.name || 'Untitled';
  const date = movie.release_date || movie.first_air_date;
  const poster = tmdbImage(movie.poster_path) || moviePosterFallback(title);
  const runtime = mediaType === 'tv'
    ? movie.episode_run_time?.[0]
    : movie.runtime;
  const language = movie.original_language ? movie.original_language.toUpperCase() : 'Not listed';
  const year = date ? date.slice(0, 4) : 'Not listed';
  const genres = Array.isArray(movie.genres) ? movie.genres : [];

  app.innerHTML = `
    <article class="movie-detail-page">
      ${renderBackButton('#/recipes')}
      <div class="movie-poster">
        ${poster
          ? `<img src="${escapeHtml(poster)}" alt="Poster for ${escapeHtml(title)}">`
          : `<span class="poster-placeholder" aria-hidden="true">${escapeHtml(title.charAt(0))}</span>`}
      </div>
      <div class="movie-copy">
        <h1>${escapeHtml(title)}</h1>
        <dl class="movie-stats">
          <div><dt>Year</dt><dd>${escapeHtml(year)}</dd></div>
          <div><dt>Language</dt><dd>${escapeHtml(language)}</dd></div>
          <div><dt>${mediaType === 'tv' ? 'Episode run time' : 'Run time'}</dt><dd>${formatMinutes(runtime)}</dd></div>
        </dl>
        <p class="movie-overview">${escapeHtml(movie.overview || 'No description is available.')}</p>
        <div class="genre-tags" aria-label="Genres">
          ${genres.length ? genres.map((genre) => `<span>${escapeHtml(genre.name)}</span>`).join('') : '<span>Genre not listed</span>'}
        </div>
      </div>
    </article>
  `;
}

function renderRecipeCard(recipe, variant = 'standard') {
  const title = recipe.title || 'Untitled recipe';
  const id = Number.isSafeInteger(Number(recipe.id)) && Number(recipe.id) > 0 ? Number(recipe.id) : '';
  const image = recipeImage(recipe);
  const calories = formatCalories(recipe);
  const time = formatMinutes(recipe.readyInMinutes);
  const imageMarkup = `<img src="${escapeHtml(image)}" alt="${escapeHtml(title)}" loading="lazy" data-fallback="${recipeFallbackImage}">`;
  const content = `
    ${imageMarkup}
    <span class="recipe-card__title">${escapeHtml(title)}</span>
    <span class="recipe-card__nutrition" title="${escapeHtml(recipe.calorieEstimateStatus || '')}">${escapeHtml(calories)}</span>
    <span class="recipe-card__time">${escapeHtml(time)}</span>
  `;

  if (!id) {
    return `<article class="recipe-card recipe-card--${variant}">${content}</article>`;
  }
  return `<a class="recipe-card recipe-card--${variant}" href="#/recipe/${id}">${content}</a>`;
}

function recipeImage(recipe) {
  return safeHttpsImage(recipe.image) || recipeFallbackImage;
}

function updateCalorieNote(recipes) {
  const note = document.querySelector('#calorie-note');
  if (!note) return;
  const needsKey = recipes.some((recipe) => recipe.calorieEstimateStatus?.startsWith('Add USDA_FDC_API_KEY'));
  const usdaRejected = recipes.some((recipe) => recipe.calorieEstimateStatus?.includes('rejected the API key'));
  const usdaLimited = recipes.some((recipe) => recipe.calorieEstimateStatus?.includes('request limit'));
  const unavailable = recipes.some((recipe) => !recipe.nutrition?.nutrients?.some((nutrient) => nutrient.name === 'Calories'));
  if (needsKey) {
    note.textContent = 'Add USDA_FDC_API_KEY to .env to enable estimated calories.';
  } else if (usdaRejected) {
    note.textContent = 'USDA rejected the API key. Replace USDA_FDC_API_KEY in .env with a valid key.';
  } else if (usdaLimited) {
    note.textContent = 'USDA request limit reached; calorie estimates will retry later.';
  } else if (unavailable) {
    note.textContent = 'Some estimates are unavailable because USDA could not match every ingredient or quantity.';
  } else {
    note.textContent = 'Calories are approximate per-serving estimates; when serving counts are missing, the estimate assumes four servings.';
  }
}

function formatCalories(recipe) {
  const nutrition = recipe.nutrition?.nutrients?.find((nutrient) => nutrient.name === 'Calories');
  const amount = Number(nutrition?.amount);
  return Number.isFinite(amount) && amount >= 0
    ? `~${Math.round(amount)} kcal/serving`
    : 'Estimate unavailable';
}

function safeHttpsImage(value) {
  if (typeof value !== 'string') return '';
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ['www.themealdb.com', 'themealdb.com'].includes(url.hostname)
      ? url.href
      : '';
  } catch {
    return '';
  }
}

function tmdbImage(path) {
  if (typeof path !== 'string' || !/^\/[\w.-]+$/.test(path)) return '';
  return `https://image.tmdb.org/t/p/w500${path}`;
}

function moviePosterFallback(title) {
  const normalized = title.toLowerCase();
  const matchingTitle = Object.keys(moviePosterFallbacks).find((key) => (
    normalized === key || normalized.startsWith(`${key}:`) || normalized.startsWith(`${key} `)
  ));
  return matchingTitle ? moviePosterFallbacks[matchingTitle] : '';
}

function getRecipeGenres(recipe) {
  if (!recipe) return ['comedy', 'adventure'];

  const ingredientNames = Array.isArray(recipe.extendedIngredients)
    ? recipe.extendedIngredients.map((ingredient) => (
      ingredient.name || ingredient.originalName || ingredient.original || ''
    ))
    : [];
  const textParts = [
    recipe.title,
    summaryText(recipe.summary),
    ...(Array.isArray(recipe.cuisines) ? recipe.cuisines : []),
    ...(Array.isArray(recipe.dishTypes) ? recipe.dishTypes : []),
    ...ingredientNames,
    ...(Array.isArray(recipe.diets) ? recipe.diets : [])
  ];
  const text = textParts.join(' ').toLowerCase();

  if (/\b(spicy|hot|jalapeno|jalapeño|chili|chile|habanero|cayenne|sriracha|wasabi|buffalo)\b/.test(text)) {
    return ['horror', 'thriller'];
  }
  if (/\b(dessert|sweet|cake|cookie|brownie|chocolate|ice cream|pudding|pastry|candy)\b/.test(text)) {
    return ['romance', 'comedy'];
  }
  if (/\b(breakfast|brunch|pancake|waffle|oatmeal|cereal|croissant)\b/.test(text)) {
    return ['family', 'comedy'];
  }
  if (/\b(italian|french|romantic|risotto|pasta)\b/.test(text)) {
    return ['romance', 'drama'];
  }
  if (/\b(indian|thai|mexican|korean|chinese|jamaican|curry|taco|enchilada)\b/.test(text)) {
    return ['adventure', 'action'];
  }
  if (/\b(japanese|sushi|ramen|soup|comfort|cozy)\b/.test(text)) {
    return ['drama', 'comedy'];
  }
  if (/\b(bbq|barbecue|grill|steak)\b/.test(text)) {
    return ['action', 'adventure'];
  }
  return ['comedy', 'adventure'];
}

function updatePairingLabel(genres) {
  const label = document.querySelector('#media-pairing');
  if (!label) return;
  const names = genres.map((genre) => genre.replace(/\b\w/g, (letter) => letter.toUpperCase()));
  label.textContent = `Paired with ${names.join(' or ')} genre recommendations`;
}

function formatMinutes(minutes) {
  return Number.isFinite(Number(minutes)) && Number(minutes) > 0
    ? `${Number(minutes)} minutes`
    : 'Not listed';
}

function summaryText(value) {
  if (typeof value !== 'string' || !value) return '';
  const documentFragment = new DOMParser().parseFromString(value, 'text/html');
  return documentFragment.body.textContent?.replace(/\s+/g, ' ').trim() || '';
}

async function requestJson(url) {
  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) {
    throw new Error(data.error || `Request failed with status ${response.status}.`);
  }
  return data;
}

function handleImageError(event) {
  const image = event.target;
  if (!(image instanceof HTMLImageElement)) return;

  const fallback = image.dataset.fallback;
  if (fallback && image.src !== new URL(fallback, window.location.href).href) {
    image.src = fallback;
    delete image.dataset.fallback;
    return;
  }
  image.hidden = true;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}
