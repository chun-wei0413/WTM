package com.wtm.discovery.adapter.out.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import java.util.ArrayDeque;
import java.util.Optional;
import org.junit.jupiter.api.Test;

class PickModelWarmupTest {
    @Test
    void concurrentVisitsShareOneLoadAndAnExplainerFailureStillLetsSearchWarmUp() {
        var jobs = new ArrayDeque<Runnable>();
        var explainer = mock(OllamaMemeExplainer.class);
        var embeddings = mock(OllamaEmbeddingAdapter.class);
        doThrow(new IllegalStateException("offline")).when(explainer).preload();
        var warmup = new PickModelWarmup(Optional.of(explainer), Optional.of(embeddings), jobs::add);

        warmup.prepare();
        warmup.prepare();
        assertThat(jobs).hasSize(1);
        jobs.remove().run();
        verify(embeddings).preload();

        warmup.prepare();
        assertThat(jobs).isEmpty();
    }
}
