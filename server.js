import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const projectDirectory = path.dirname(fileURLToPath(import.meta.url));
const publicDirectory = path.join(projectDirectory, 'public');
const port = Number.parseInt(process.env.PORT ?? '3000', 10);
const mealDbApiKey = process.env.THEMEALDB_API_KEY?.trim() || '1';
const mealDbBaseUrl = `https://www.themealdb.com/api/json/v1/${encodeURIComponent(mealDbApiKey)}`;
const usdaBaseUrl = 'https://api.nal.usda.gov/fdc/v1';
const tmdbBaseUrl = 'https://api.themoviedb.org/3';
const mealDbCategories = new Map([
  ['beef', 'Beef'],
  ['breakfast', 'Breakfast'],
  ['chicken', 'Chicken'],
  ['dessert', 'Dessert'],
  ['goat', 'Goat'],
  ['lamb', 'Lamb'],
  ['miscellaneous', 'Miscellaneous'],
  ['pasta', 'Pasta'],
  ['pork', 'Pork'],
  ['seafood', 'Seafood'],
  ['side', 'Side'],
  ['starter', 'Starter'],
  ['vegan', 'Vegan'],
  ['vegetarian', 'Vegetarian']
]);
const supportedDiets = new Set(['gluten free', 'vegan']);
const supportedTastes = new Set(['sweet', 'spicy']);
const supportedMediaTypes = new Set(['movie', 'tv']);
const mealDbCache = new Map();
const mealDbPending = new Map();
const usdaIngredientCache = new Map();
const usdaIngredientPending = new Map();
let usdaFailure = null;
let usdaFailureExpiresAt = 0;
const recipeNutritionCache = new Map();
const recipeNutritionPending = new Map();
const cacheDurationMs = 24 * 60 * 60 * 1000;
const tmdbGenreIds = new Map([
  ['action', '28'],
  ['adventure', '12'],
  ['animation', '16'],
  ['comedy', '35'],
  ['crime', '80'],
  ['documentary', '99'],
  ['drama', '18'],
  ['family', '10751'],
  ['fantasy', '14'],
  ['horror', '27'],
  ['mystery', '9648'],
  ['romance', '10749'],
  ['science fiction', '878'],
  ['thriller', '53'],
  ['western', '37']
]);
const tvTmdbGenreIds = new Map([
  ['action', '10759'],
  ['adventure', '10759'],
  ['animation', '16'],
  ['comedy', '35'],
  ['crime', '80'],
  ['documentary', '99'],
  ['drama', '18'],
  ['family', '10751'],
  ['fantasy', '10765'],
  ['horror', '9648'],
  ['mystery', '9648'],
  ['romance', '10749'],
  ['science fiction', '10765'],
  ['thriller', '9648'],
  ['western', '37']
]);
app.get('/api/recipes', async (req, res) => {
  const query = getOptionalString(req.query.query);
  const requestedType = getOptionalString(req.query.type);
  const diet = getOptionalString(req.query.diet);
  const ingredients = getOptionalString(req.query.includeIngredients);
  const taste = getOptionalString(req.query.taste);
  const requestedNumber = getOptionalInteger(req.query.number, 1, 24);
  const number = requestedNumber ?? 12;
  const category = requestedType ? mealDbCategories.get(requestedType.toLowerCase()) : '';
  const normalizedDiets = diet === null
    ? []
    : diet.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
  const normalizedTastes = taste === null
    ? []
    : taste.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);

  if (
    query === null ||
    requestedType === null ||
    diet === null ||
    ingredients === null ||
    taste === null ||
    requestedNumber === null
  ) {
    return res.status(400).json({ error: 'One or more recipe filters are invalid.' });
  }
  if (query.length > 100 || ingredients.length > 200) {
    return res.status(400).json({ error: 'Search text is too long.' });
  }
  if (requestedType && !category) {
    return res.status(400).json({ error: 'The selected recipe category is not supported.' });
  }
  if (normalizedDiets.some((item) => !supportedDiets.has(item))) {
    return res.status(400).json({ error: 'One or more selected diets are not supported.' });
  }
  if (normalizedTastes.some((item) => !supportedTastes.has(item))) {
    return res.status(400).json({ error: 'One or more selected tastes are not supported.' });
  }

  try {
    const ingredientList = ingredients
      ? ingredients.split(',').map((item) => item.trim()).filter(Boolean)
      : [];
    let meals;

    if (query) {
      meals = await searchMealCandidates(query, number);
      if (meals.length === 0) {
        meals = await getMealCandidates({ ingredient: query }, number);
      }
    } else if (category || ingredientList.length || normalizedDiets.includes('vegan')) {
      meals = await getMealCandidates({
        category: category || (normalizedDiets.includes('vegan') ? 'Vegan' : ''),
        ingredient: ingredientList[0]
      }, number);
    } else {
      meals = await getFeaturedMeals();
    }

    const filteredMeals = meals.filter((meal) => matchesMealFilters(meal, {
      category,
      ingredients: ingredientList,
      diets: normalizedDiets,
      tastes: normalizedTastes,
      query
    }));
    const results = await normalizeMeals(filteredMeals.slice(0, number));
    return res.json({ results, totalResults: filteredMeals.length });
  } catch (error) {
    console.error('Could not retrieve recipes from TheMealDB:', error);
    return res.status(502).json({ error: 'Could not retrieve recipes from TheMealDB. Please try again later.' });
  }
});

app.get('/api/recipes/:id/similar', async (req, res) => {
  const recipeId = getResourceId(req.params.id);
  if (!recipeId) {
    return res.status(400).json({ error: 'A valid recipe ID is required.' });
  }

  try {
    const recipe = await getMealDetails(recipeId);
    const firstIngredient = getMealIngredients(recipe)[0]?.name;
    const similarMeals = await getMealCandidates({
      category: recipe.strCategory || '',
      ingredient: recipe.strCategory ? '' : firstIngredient
    }, 3, recipeId);
    const results = await normalizeMeals(similarMeals.slice(0, 3));
    return res.json(results);
  } catch (error) {
    console.error('Could not retrieve similar recipes from TheMealDB:', error);
    return res.status(502).json({ error: 'Could not retrieve similar recipes from TheMealDB. Please try again later.' });
  }
});

app.get('/api/recipes/:id', async (req, res) => {
  const recipeId = getResourceId(req.params.id);
  if (!recipeId) {
    return res.status(400).json({ error: 'A valid recipe ID is required.' });
  }

  try {
    const recipe = await getMealDetails(recipeId);
    return res.json(await normalizeMeal(recipe));
  } catch (error) {
    console.error('Could not retrieve recipe from TheMealDB:', error);
    return res.status(502).json({ error: 'Could not retrieve this recipe from TheMealDB. Please try again later.' });
  }
});

app.get('/api/movies', async (req, res) => {
  const requestedMediaType = getOptionalString(req.query.type);
  const requestedGenre = getOptionalString(req.query.genre);
  if (requestedGenre === null) {
    return res.status(400).json({ error: 'The selected media genre is invalid.' });
  }
  if (requestedMediaType === null) {
    return res.status(400).json({ error: 'Choose either movie or tv media.' });
  }
  const mediaType = requestedMediaType || 'movie';
  if (!supportedMediaTypes.has(mediaType)) {
    return res.status(400).json({ error: 'Choose either movie or tv media.' });
  }

  const genreNames = requestedGenre
    ? requestedGenre.split(',').map((genre) => genre.trim().toLowerCase()).filter(Boolean)
    : [];
  if (genreNames.some((genre) => !tmdbGenreIds.has(genre))) {
    return res.status(400).json({ error: 'One or more selected media genres are not supported.' });
  }

  const genreMap = mediaType === 'tv' ? tvTmdbGenreIds : tmdbGenreIds;
  if (genreNames.some((genre) => !genreMap.has(genre))) {
    return res.status(400).json({ error: 'One or more selected media genres are not supported.' });
  }

  const url = tmdbUrl(`/discover/${mediaType}`, {
    language: 'en-US',
    sort_by: 'popularity.desc',
    'vote_count.gte': '50'
  });
  if (!url) {
    return res.status(500).json({ error: 'Add TMDB_READ_ACCESS_TOKEN or TMDB_API_KEY to the project .env file.' });
  }
  if (genreNames.length) {
    url.searchParams.set('with_genres', genreNames.map((genre) => genreMap.get(genre)).join(','));
  }

  return proxyJson(res, 'TMDB', url, tmdbOptions());
});

app.get('/api/movies/:mediaType/:id', async (req, res) => {
  const { mediaType } = req.params;
  const mediaId = getResourceId(req.params.id);
  if (!supportedMediaTypes.has(mediaType) || !mediaId) {
    return res.status(400).json({ error: 'A valid movie or TV show ID is required.' });
  }

  const url = tmdbUrl(`/${mediaType}/${mediaId}`, { language: 'en-US' });
  if (!url) {
    return res.status(500).json({ error: 'Add TMDB_READ_ACCESS_TOKEN or TMDB_API_KEY to the project .env file.' });
  }

  return proxyJson(res, 'TMDB', url, tmdbOptions());
});

app.use('/api', (req, res) => {
  res.status(404).json({ error: 'API route not found.' });
});

app.use(express.static(publicDirectory));

app.get('*path', (req, res) => {
  res.sendFile(path.join(publicDirectory, 'index.html'));
});

app.listen(port, () => {
  console.log(`Savor & Screen is running at http://localhost:${port}`);
});

function getOptionalString(value) {
  if (value === undefined) return '';
  if (typeof value !== 'string') return null;
  return value.trim();
}

function getOptionalInteger(value, minimum, maximum) {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) return null;
  return number;
}

function getResourceId(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

async function mealDbRequest(endpoint, parameters = {}) {
  const url = new URL(`${mealDbBaseUrl}/${endpoint}`);
  for (const [key, value] of Object.entries(parameters)) {
    url.searchParams.set(key, value);
  }

  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) {
    throw new Error(`TheMealDB returned HTTP ${response.status}.`);
  }
  return data;
}

async function cachedValue(cache, pending, key, loader, shouldCache = () => true) {
  const cached = cache.get(key);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  if (pending.has(key)) return pending.get(key);

  const request = Promise.resolve().then(loader);
  pending.set(key, request);
  try {
    const value = await request;
    if (shouldCache(value)) {
      cache.set(key, { value, expiresAt: Date.now() + cacheDurationMs });
    }
    return value;
  } finally {
    pending.delete(key);
  }
}

async function getMealDetails(recipeId) {
  return cachedValue(mealDbCache, mealDbPending, `meal:${recipeId}`, async () => {
    const data = await mealDbRequest('lookup.php', { i: String(recipeId) });
    const recipe = Array.isArray(data.meals) ? data.meals[0] : null;
    if (!recipe) throw new Error(`TheMealDB did not find recipe ${recipeId}.`);
    return recipe;
  });
}

async function searchMealCandidates(query) {
  const data = await mealDbRequest('search.php', { s: query });
  return Array.isArray(data.meals) ? data.meals : [];
}

async function getFeaturedMeals() {
  const queries = ['chicken', 'pasta', 'curry', 'soup', 'cake'];
  const results = await Promise.all(queries.map((query) => searchMealCandidates(query)));
  return dedupeMeals(results.flat());
}

async function getMealCandidates({ category = '', ingredient = '' }, number, excludedId = '') {
  if (!category && !ingredient) return getFeaturedMeals();

  const parameters = category
    ? { c: category }
    : { i: ingredient.trim().replace(/\s+/g, '_') };
  const data = await mealDbRequest('filter.php', parameters);
  const candidates = Array.isArray(data.meals) ? data.meals : [];
  const lookupCount = Math.min(Math.max(number * 4, 12), 48);
  const selected = candidates
    .filter((meal) => String(meal.idMeal) !== String(excludedId))
    .slice(0, lookupCount);
  return dedupeMeals(await mapWithConcurrency(selected, 5, (meal) => getMealDetails(Number(meal.idMeal))));
}

function dedupeMeals(meals) {
  const uniqueMeals = new Map();
  for (const meal of meals) {
    if (meal && meal.idMeal && !uniqueMeals.has(String(meal.idMeal))) {
      uniqueMeals.set(String(meal.idMeal), meal);
    }
  }
  return [...uniqueMeals.values()];
}

function matchesMealFilters(meal, filters) {
  const ingredients = getMealIngredients(meal).map((ingredient) => ingredient.name.toLowerCase());
  const category = String(meal.strCategory || '').toLowerCase();
  const text = [
    meal.strMeal,
    meal.strArea,
    meal.strCategory,
    meal.strInstructions,
    ...ingredients
  ].join(' ').toLowerCase();

  if (filters.category && category !== filters.category.toLowerCase()) return false;
  if (filters.ingredients.some((wanted) => (
    !ingredients.some((name) => name.includes(wanted.toLowerCase()))
  ))) return false;
  if (filters.diets.includes('vegan') && !isVeganMeal(category, text)) return false;
  if (filters.diets.includes('gluten free') && /\b(wheat|flour|bread|breadcrumbs|pasta|couscous|barley|rye|soy sauce)\b/.test(text)) {
    return false;
  }
  if (filters.tastes.includes('spicy') && !/\b(spicy|chili|chilli|jalapeno|jalapeño|cayenne|sriracha|hot sauce|pepper flakes)\b/.test(text)) {
    return false;
  }
  if (filters.tastes.includes('sweet') && !/\b(sweet|dessert|cake|cookie|brownie|chocolate|sugar|honey|syrup|pudding|pastry|jam)\b/.test(text)) {
    return false;
  }
  return true;
}

function isVeganMeal(category, text) {
  if (category === 'vegan') return true;
  return !/\b(beef|chicken|pork|lamb|goat|meat|fish|salmon|tuna|shrimp|prawn|anchov|egg|milk|cream|butter|cheese|yogurt|honey|gelatin|lard|fish sauce|oyster sauce)\b/.test(text);
}

function getMealIngredients(meal) {
  const ingredients = [];
  for (let index = 1; index <= 20; index += 1) {
    const name = meal[`strIngredient${index}`]?.trim();
    if (!name) continue;
    const measure = meal[`strMeasure${index}`]?.trim() || '';
    ingredients.push({
      name,
      measure,
      original: [measure, name].filter(Boolean).join(' ')
    });
  }
  return ingredients;
}

async function normalizeMeals(meals) {
  return mapWithConcurrency(meals, 2, normalizeMeal);
}

async function normalizeMeal(meal) {
  const id = Number(meal.idMeal);
  const estimate = await cachedValue(
    recipeNutritionCache,
    recipeNutritionPending,
    `nutrition:${id}`,
    () => estimateMealCalories(meal),
    (result) => !/temporarily unavailable|rejected the API key|request limit/i.test(result.status)
  );
  const ingredients = getMealIngredients(meal);
  const instructions = meal.strInstructions || '';
  const steps = instructions
    .split(/\r?\n+/)
    .map((step) => step.trim())
    .filter(Boolean);
  const parsedSteps = steps.length > 1
    ? steps
    : (instructions.match(/[^.!?]+[.!?]?/g) || []).map((step) => step.trim()).filter(Boolean);

  return {
    id,
    title: meal.strMeal || 'Untitled recipe',
    image: meal.strMealThumb || '',
    summary: [meal.strArea, meal.strCategory].filter(Boolean).join(' · '),
    instructions,
    analyzedInstructions: [{ steps: parsedSteps.map((step) => ({ step })) }],
    extendedIngredients: ingredients.map((ingredient) => ({
      name: ingredient.name,
      originalName: ingredient.name,
      original: ingredient.original
    })),
    readyInMinutes: null,
    preparationMinutes: null,
    cookingMinutes: null,
    servings: estimate.servings,
    servingsEstimated: estimate.servingsEstimated,
    cuisines: meal.strArea ? [meal.strArea] : [],
    dishTypes: meal.strCategory ? [meal.strCategory] : [],
    diets: meal.strCategory?.toLowerCase() === 'vegan' ? ['vegan'] : [],
    calorieEstimateStatus: estimate.status,
    nutrition: {
      nutrients: Number.isFinite(estimate.caloriesPerServing)
        ? [{ name: 'Calories', amount: estimate.caloriesPerServing, unit: 'kcal' }]
        : []
    }
  };
}

async function mapWithConcurrency(values, concurrency, mapper) {
  const results = new Array(values.length);
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, values.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < values.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await mapper(values[currentIndex], currentIndex);
    }
  }));
  return results;
}

async function estimateMealCalories(meal) {
  const servingInfo = getMealServings(meal);
  const ingredients = getMealIngredients(meal);
  const apiKey = process.env.USDA_FDC_API_KEY;
  if (!apiKey) {
    return {
      caloriesPerServing: null,
      servings: servingInfo.count,
      servingsEstimated: servingInfo.estimated,
      status: 'Add USDA_FDC_API_KEY to .env to estimate calories.'
    };
  }
  if (ingredients.length === 0) {
    return {
      caloriesPerServing: null,
      servings: servingInfo.count,
      servingsEstimated: servingInfo.estimated,
      status: 'This recipe has no ingredient quantities to estimate.'
    };
  }

  const measuredIngredients = ingredients.map((ingredient) => ({
    ...ingredient,
    grams: measureToGrams(ingredient.measure, ingredient.name)
  }));
  const unmeasured = measuredIngredients.filter((ingredient) => ingredient.grams === null);
  if (unmeasured.length) {
    return {
      caloriesPerServing: null,
      servings: servingInfo.count,
      servingsEstimated: servingInfo.estimated,
      status: `Could not estimate quantities for: ${unmeasured.map((ingredient) => ingredient.name).join(', ')}.`
    };
  }

  try {
    const energyValues = await mapWithConcurrency(measuredIngredients, 2, (ingredient) => (
      ingredient.grams === 0 ? 0 : getUsdaCaloriesPer100g(ingredient.name)
    ));
    const missing = energyValues
      .map((calories, index) => calories === null ? measuredIngredients[index].name : '')
      .filter(Boolean);
    if (missing.length) {
      return {
        caloriesPerServing: null,
        servings: servingInfo.count,
        servingsEstimated: servingInfo.estimated,
        status: `USDA data was not found for: ${missing.join(', ')}.`
      };
    }

    const totalCalories = measuredIngredients.reduce((total, ingredient, index) => (
      total + (ingredient.grams * energyValues[index] / 100)
    ), 0);
    return {
      caloriesPerServing: totalCalories / servingInfo.count,
      servings: servingInfo.count,
      servingsEstimated: servingInfo.estimated,
      status: 'Estimated using USDA ingredient data.'
    };
  } catch (error) {
    const status = error.status;
    if (status !== 401 && status !== 403 && status !== 429) {
      console.error(`Could not estimate calories for TheMealDB recipe ${meal.idMeal}:`, error);
    }
    const message = status === 401 || status === 403
      ? 'USDA rejected the API key. Check USDA_FDC_API_KEY in .env.'
      : status === 429
        ? 'USDA request limit reached. Try again later.'
        : 'USDA calorie estimation is temporarily unavailable.';
    return {
      caloriesPerServing: null,
      servings: servingInfo.count,
      servingsEstimated: servingInfo.estimated,
      status: message
    };
  }
}

function getMealServings(meal) {
  const text = `${meal.strServings || ''} ${meal.strInstructions || ''}`;
  const match = text.match(/\b(?:serves?|servings?|makes?|yield)\s*(?:about\s*)?(\d{1,2})\b/i);
  const count = match ? Number(match[1]) : 4;
  return {
    count: Number.isSafeInteger(count) && count > 0 ? count : 4,
    estimated: !match
  };
}

async function getUsdaCaloriesPer100g(ingredientName) {
  const key = ingredientName.trim().toLowerCase();
  return cachedValue(usdaIngredientCache, usdaIngredientPending, `ingredient:${key}`, async () => {
    const firstSearch = await searchUsdaFoods(ingredientName);
    const firstMatch = selectUsdaEnergy(firstSearch, ingredientName);
    if (firstMatch !== null) return firstMatch;

    const refinedSearch = await searchUsdaFoods(`${ingredientName} raw`);
    return selectUsdaEnergy(refinedSearch, ingredientName);
  });
}

async function searchUsdaFoods(query) {
  if (usdaFailure && usdaFailureExpiresAt > Date.now()) {
    const error = new Error(usdaFailure.message);
    error.status = usdaFailure.status;
    throw error;
  }

  const apiKey = process.env.USDA_FDC_API_KEY;
  const url = new URL(`${usdaBaseUrl}/foods/search`);
  url.searchParams.set('query', query);
  url.searchParams.set('dataType', 'Foundation,SR Legacy');
  url.searchParams.set('pageSize', '10');
  url.searchParams.set('api_key', apiKey);

  const response = await fetch(url);
  const data = await response.json();
  if (!response.ok) {
    const message = response.status === 401 || response.status === 403
      ? 'USDA rejected the API key. Check USDA_FDC_API_KEY in .env.'
      : response.status === 429
        ? 'USDA request limit reached. Try again later.'
        : `USDA FoodData Central returned HTTP ${response.status}.`;
    if (response.status === 401 || response.status === 403 || response.status === 429) {
      if (!usdaFailure || usdaFailureExpiresAt <= Date.now()) {
        console.error(`USDA FoodData Central returned HTTP ${response.status}.`);
      }
      usdaFailure = { message, status: response.status };
      usdaFailureExpiresAt = Date.now() + (response.status === 429 ? 60_000 : 10 * 60_000);
    }
    const error = new Error(message);
    error.status = response.status;
    throw error;
  }
  return Array.isArray(data.foods) ? data.foods : [];
}

function selectUsdaEnergy(foods, ingredientName) {
  const wantedWords = normalizeFoodWords(ingredientName);
  const matches = [];
  for (const food of foods) {
    const nutrient = (food.foodNutrients || []).find((item) => (
      /energy/i.test(item.nutrientName || '') && Number.isFinite(Number(item.value))
    ));
    if (!nutrient) continue;

    const unit = String(nutrient.unitName || '').toLowerCase();
    const amount = Number(nutrient.value);
    const calories = unit === 'kcal'
      ? amount
      : unit === 'kj'
        ? amount / 4.184
        : null;
    if (!Number.isFinite(calories)) continue;

    const description = String(food.description || '').toLowerCase();
    const descriptionWords = new Set(normalizeFoodWords(description));
    const overlap = wantedWords.filter((word) => [...descriptionWords].some((candidate) => (
      candidate === word || candidate.startsWith(word) || word.startsWith(candidate)
    ))).length;
    let score = overlap * 4;
    if (food.dataType === 'Foundation') score += 1;
    if (/\b(raw|unprepared)\b/.test(description)) score += 2;
    if (/\b(breaded|deli|lunchmeat|seasoned|sauce|prepared)\b/.test(description)) score -= 5;
    if (score > 0) matches.push({ score, calories });
  }

  matches.sort((first, second) => second.score - first.score);
  return matches.length ? matches[0].calories : null;
}

function normalizeFoodWords(value) {
  return String(value).toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && ![
      'fresh', 'raw', 'cooked', 'chopped', 'diced', 'sliced', 'minced',
      'large', 'medium', 'small', 'whole', 'boneless', 'skinless'
    ].includes(word));
}

function measureToGrams(measure, ingredientName) {
  const original = String(measure || '').trim().toLowerCase();
  const name = String(ingredientName || '').toLowerCase();
  if (!original) return null;
  if (/\b(to taste|as needed|optional)\b/.test(original)) {
    return /\b(salt|pepper|water|spice|seasoning|bay leaves?|herbs?)\b/.test(name) ? 0 : null;
  }

  const normalized = original
    .replace(/½/g, '1/2')
    .replace(/⅓/g, '1/3')
    .replace(/⅔/g, '2/3')
    .replace(/¼/g, '1/4')
    .replace(/¾/g, '3/4')
    .replace(/⅛/g, '1/8')
    .replace(/⅜/g, '3/8')
    .replace(/⅝/g, '5/8')
    .replace(/⅞/g, '7/8');
  const quantityPattern = String.raw`(\d+\s+\d+\s*\/\s*\d+|\d+\s*\/\s*\d+|\d+(?:\.\d+)?)`;
  const leadingQuantity = normalized.match(new RegExp(`^\\s*${quantityPattern}\\s*(.*)$`));
  let quantityText = leadingQuantity?.[1];
  let unitText = leadingQuantity?.[2] || '';
  if (!leadingQuantity) {
    const embeddedQuantity = normalized.match(new RegExp(`(?:^|\\s)${quantityPattern}(?:\\s|$)`));
    if (!embeddedQuantity) return estimateVagueMeasure(original, name);
    quantityText = embeddedQuantity[1];
    unitText = `${normalized.slice(0, embeddedQuantity.index)} ${normalized.slice(embeddedQuantity.index + embeddedQuantity[0].length)}`;
  }

  const quantity = parseQuantity(quantityText);
  const unit = unitText
    .replace(/\b(finely|roughly|thinly|chopped|diced|sliced|minced|grated|crushed|peeled|dried|fresh|boneless|skinless|skin|zest|juice|of|for|brushing)\b/g, ' ')
    .replace(/[().]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!Number.isFinite(quantity) || quantity <= 0) return null;
  if (/\bpinch(?:es)?\b/.test(unit) && /\b(salt|pepper|spice|seasoning)\b/.test(name)) {
    return quantity * 0.3;
  }
  if (/\bdash(?:es)?\b/.test(unit) && /\b(salt|pepper|spice|seasoning)\b/.test(name)) {
    return quantity * 0.6;
  }

  const packageAmount = unit.match(/(\d+(?:\.\d+)?)\s*(kg|g|ml|l|oz|lb)\b/);
  if (packageAmount) {
    const packageUnit = packageAmount[2];
    const unitGrams = massUnitGrams(packageUnit, 1)
      ?? volumeUnitGrams(packageUnit, 1, name);
    return unitGrams === null ? null : quantity * Number(packageAmount[1]) * unitGrams;
  }

  const mass = massUnitGrams(unit, quantity);
  if (mass !== null) return mass;
  const volume = volumeUnitGrams(unit, quantity, name);
  if (volume !== null) return volume;

  const sizeMatch = unit.match(/\b(small|medium|large)\b/);
  const itemCount = countUnitGrams(unit, name, sizeMatch?.[1] || '');
  if (itemCount !== null) return quantity * itemCount;
  if (!unit) {
    const defaultItem = countUnitGrams('', name, '');
    return defaultItem === null ? null : quantity * defaultItem;
  }
  return null;
}

function estimateVagueMeasure(measure, ingredientName) {
  if (/\b(pinches?|dashes?)\b/.test(measure) && /\b(salt|pepper|spice|seasoning)\b/.test(ingredientName)) {
    return 0.5;
  }
  if (/\b(for brushing|to grease|for greasing)\b/.test(measure) && /\b(oil|butter)\b/.test(ingredientName)) {
    return 5;
  }
  if (/\b(handful)\b/.test(measure)) {
    return /\b(herbs?|parsley|cilantro|coriander)\b/.test(ingredientName) ? 15 : 30;
  }
  if (/\b(chopped|to garnish|garnish)\b/.test(measure) && /\b(herbs?|parsley|cilantro|coriander)\b/.test(ingredientName)) {
    return 5;
  }
  if (/\b(piece|knob)\b/.test(measure) && /\b(ginger)\b/.test(ingredientName)) {
    return /\blarge\b/.test(measure) ? 30 : 15;
  }
  if (/\b(salt|pepper|water|spice|seasoning|bay leaves?)\b/.test(ingredientName)) return 0;
  return null;
}

function parseQuantity(value) {
  const parts = value.trim().split(/\s+/);
  if (parts.length === 2 && parts[1].includes('/')) {
    const [numerator, denominator] = parts[1].split('/').map(Number);
    return Number(parts[0]) + numerator / denominator;
  }
  if (value.includes('/')) {
    const [numerator, denominator] = value.split('/').map(Number);
    return numerator / denominator;
  }
  return Number(value);
}

function massUnitGrams(unit, amount) {
  const normalized = unit.toLowerCase().replace(/\./g, '').trim();
  const factors = new Map([
    ['g', 1], ['gram', 1], ['grams', 1],
    ['kg', 1000], ['kilogram', 1000], ['kilograms', 1000],
    ['mg', 0.001], ['milligram', 0.001], ['milligrams', 0.001],
    ['oz', 28.3495], ['ounce', 28.3495], ['ounces', 28.3495],
    ['lb', 453.592], ['lbs', 453.592], ['pound', 453.592], ['pounds', 453.592]
  ]);
  const unitName = normalized.split(' ')[0];
  const factor = factors.get(normalized) ?? factors.get(unitName);
  return factor === undefined ? null : amount * factor;
}

function volumeUnitGrams(unit, amount, ingredientName) {
  const normalized = unit.toLowerCase().replace(/\./g, '').trim();
  const factors = new Map([
    ['ml', 1], ['milliliter', 1], ['milliliters', 1],
    ['l', 1000], ['liter', 1000], ['liters', 1000],
    ['tsp', 4.9289], ['teaspoon', 4.9289], ['teaspoons', 4.9289],
    ['tbs', 14.7868], ['tbsp', 14.7868], ['tbsps', 14.7868], ['tblsp', 14.7868], ['tblspn', 14.7868],
    ['tbsp', 14.7868], ['tablespoon', 14.7868], ['tablespoons', 14.7868],
    ['cup', 236.588], ['cups', 236.588],
    ['fl oz', 29.5735], ['fluid ounce', 29.5735], ['fluid ounces', 29.5735],
    ['pint', 473.176], ['pints', 473.176],
    ['quart', 946.353], ['quarts', 946.353]
  ]);
  const unitName = normalized.split(' ')[0];
  const factor = factors.get(normalized) ?? factors.get(unitName);
  if (factor === undefined) return null;

  const density = /\b(oil|olive oil|vegetable oil)\b/.test(ingredientName) ? 0.92
    : /\b(flour)\b/.test(ingredientName) ? 0.53
      : /\b(sugar)\b/.test(ingredientName) ? 0.8
        : /\b(honey|syrup)\b/.test(ingredientName) ? 1.35
          : /\b(rice|oats)\b/.test(ingredientName) ? 0.85
            : 1;
  return amount * factor * density;
}

function countUnitGrams(unit, ingredientName, size) {
  const normalizedUnit = unit.toLowerCase();
  if (/\b(cloves?)\b/.test(normalizedUnit)) return 3;
  if (/\bgarlic\b/.test(ingredientName)) {
    if (/\b(bulbs?|heads?)\b/.test(normalizedUnit)) return 50;
    if (!normalizedUnit) return 3;
  }
  if (/\b(eggs?)\b/.test(normalizedUnit) || /\begg\b/.test(ingredientName)) {
    return size === 'small' ? 44 : size === 'large' ? 56 : 50;
  }
  if (/\b(slices?)\b/.test(normalizedUnit)) {
    if (/\b(bacon)\b/.test(ingredientName)) return 8;
    if (/\b(cheese)\b/.test(ingredientName)) return 20;
    if (/\b(bread)\b/.test(ingredientName)) return 30;
  }
  if (/\b(handfuls?)\b/.test(normalizedUnit)) {
    if (/\b(spinach|greens)\b/.test(ingredientName)) return 30;
    if (/\b(herbs?|parsley|cilantro|coriander)\b/.test(ingredientName)) return 15;
  }
  if (/\b(bunches?)\b/.test(normalizedUnit) && /\b(herbs?|parsley|cilantro|coriander)\b/.test(ingredientName)) return 60;
  if (/\b(sprigs?)\b/.test(normalizedUnit) && /\b(herbs?|thyme|rosemary|parsley|cilantro|coriander)\b/.test(ingredientName)) return 1;
  if (/\b(stock cubes?|bouillon cubes?)\b/.test(ingredientName)) return 10;
  if (/\b(bay leaves?)\b/.test(ingredientName)) return 0.2;
  if (/\b(olives?)\b/.test(ingredientName)) return 3;
  if (/\b(scallions?|spring onions?|green onions?)\b/.test(ingredientName)) return 15;

  const weights = [
    { pattern: /\b(onions?|shallots?)\b/, small: 70, medium: 110, large: 150 },
    { pattern: /\b(tomatoes?)\b/, small: 91, medium: 123, large: 182 },
    { pattern: /\b(potatoes?)\b/, small: 138, medium: 173, large: 369 },
    { pattern: /\b(carrots?)\b/, small: 50, medium: 61, large: 72 },
    { pattern: /\b(bell peppers?|capsicums?)\b/, small: 74, medium: 119, large: 164 },
    { pattern: /\b(chili|chilis|chilli|chillis|chile|chiles|jalapeno|jalapenos)\b/, small: 10, medium: 15, large: 25 },
    { pattern: /\b(chicken drumsticks?)\b/, small: 75, medium: 100, large: 120 },
    { pattern: /\b(chicken thighs?)\b/, small: 75, medium: 100, large: 130 },
    { pattern: /\b(chicken legs?)\b/, small: 100, medium: 140, large: 180 },
    { pattern: /\b(whole chicken|chicken)\b/, small: 900, medium: 1200, large: 1600 },
    { pattern: /\b(dried apricots?)\b/, small: 8, medium: 9, large: 10 },
    { pattern: /\b(lemons?|limes?)\b/, small: 40, medium: 58, large: 84 },
    { pattern: /\b(apples?)\b/, small: 149, medium: 182, large: 223 },
    { pattern: /\b(bananas?)\b/, small: 81, medium: 118, large: 136 },
    { pattern: /\b(mushrooms?)\b/, small: 12, medium: 18, large: 27 },
    { pattern: /\b(clove|garlic)\b/, small: 3, medium: 3, large: 3 }
  ];
  const match = weights.find((weight) => weight.pattern.test(ingredientName));
  if (!match) return null;
  return match[size || 'medium'];
}

function tmdbUrl(pathname, parameters) {
  const url = new URL(`${tmdbBaseUrl}${pathname}`);
  for (const [key, value] of Object.entries(parameters)) {
    url.searchParams.set(key, value);
  }

  const accessToken = process.env.TMDB_READ_ACCESS_TOKEN;
  const apiKey = process.env.TMDB_API_KEY;
  if (!accessToken && apiKey) url.searchParams.set('api_key', apiKey);
  if (!accessToken && !apiKey) return null;
  return url;
}

function tmdbOptions() {
  const accessToken = process.env.TMDB_READ_ACCESS_TOKEN;
  return accessToken
    ? { headers: { Authorization: `Bearer ${accessToken}` } }
    : {};
}

async function proxyJson(res, service, url, options = {}) {
  try {
    const response = await fetch(url, options);
    const data = await response.json();

    if (!response.ok) {
      console.error(`${service} returned HTTP ${response.status}.`);
      return res.status(502).json({ error: `${service} returned HTTP ${response.status}. Check the API credentials and usage limits.` });
    }

    return res.json(data);
  } catch (error) {
    console.error(`Could not retrieve data from ${service}:`, error);
    return res.status(502).json({ error: `Could not retrieve data from ${service}.` });
  }
}
