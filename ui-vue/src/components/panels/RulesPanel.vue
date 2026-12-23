<script setup lang="ts">
import { useGameI18n } from '../../composables/useGameI18n';

// Rules shown in the lobby; texts live in the i18n catalogs (rules.*).
const FLOW = ['start', 'mayor', 'amor', 'night', 'morning', 'vote', 'next', 'host'];
const ACTIVE_ROLES = [
  'werewolf',
  'seer',
  'witch',
  'guard',
  'harlot',
  'hunter',
  'armor',
  'jesus',
  'joker',
  'villager',
];
const WIN = ['village', 'wolves', 'witch', 'lovers', 'joker', 'draw'];

const { t, roleName, passiveRoleName } = useGameI18n();
</script>

<template>
  <section id="rules-panel" class="panel rules-panel">
    <details>
      <summary>
        <h2>{{ t('rules.title') }}</h2>
        <span class="rules-hint">{{ t('rules.summary') }}</span>
      </summary>
      <p>{{ t('rules.intro') }}</p>

      <h3>{{ t('rules.flowTitle') }}</h3>
      <ol>
        <li v-for="key in FLOW" :key="key">{{ t(`rules.flow.${key}`) }}</li>
      </ol>

      <h3>{{ t('rules.activeTitle') }}</h3>
      <dl>
        <template v-for="role in ACTIVE_ROLES" :key="role">
          <dt>{{ roleName(role) }}</dt>
          <dd>{{ t(`rules.roles.${role}`) }}</dd>
        </template>
      </dl>

      <h3>{{ t('rules.passiveTitle') }}</h3>
      <dl>
        <dt>{{ passiveRoleName('mayor') }}</dt>
        <dd>{{ t('rules.roles.mayor') }}</dd>
      </dl>

      <h3>{{ t('rules.winTitle') }}</h3>
      <ul>
        <li v-for="key in WIN" :key="key">{{ t(`rules.win.${key}`) }}</li>
      </ul>
    </details>
  </section>
</template>

<style scoped>
summary {
  display: flex;
  align-items: baseline;
  gap: 0.75rem;
  cursor: pointer;
}

summary h2 {
  margin: 0;
}

.rules-hint {
  font-size: 0.875rem;
  color: rgba(148, 163, 184, 0.9);
}

details[open] .rules-hint {
  display: none;
}

dt {
  font-weight: 600;
  margin-top: 0.75rem;
}

dd {
  margin: 0.25rem 0 0;
  line-height: 1.5;
}

li {
  line-height: 1.5;
  margin-bottom: 0.4rem;
}
</style>
