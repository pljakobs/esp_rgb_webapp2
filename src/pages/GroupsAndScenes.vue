<template>
  <div class="interaction-page">
    <scenesCard :collapsed="false" />
    <div class="row justify-center q-mt-md">
      <q-btn
        flat
        dense
        label="Try the redesign prototype"
        @click="$router.push('/GroupsScenesRedesign')"
      >
        <template v-slot:default>
          <svgIcon name="article" size="18px" />
          <span class="q-ml-sm">Try the redesign prototype</span>
        </template>
      </q-btn>
    </div>
  </div>
</template>

<script>
import scenesCard from "src/components/cards/scenesCard.vue";

export default {
  components: {
    scenesCard,
  },

  setup() {
    return {
      scenesCard,
    };
  },
};
</script>

<style scoped>
.interaction-page {
  min-height: 80vh;
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: flex-start;
}

.interaction-page :deep(.inset-scroll-area) {
  height: 80vh;
}
</style>
