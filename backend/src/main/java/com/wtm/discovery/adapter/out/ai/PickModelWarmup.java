package com.wtm.discovery.adapter.out.ai;

import com.wtm.discovery.usecase.port.in.command.PreparePickUseCase;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.core.task.TaskExecutor;
import org.springframework.stereotype.Component;

@Component
class PickModelWarmup implements PreparePickUseCase {
    private static final Logger log = LoggerFactory.getLogger(PickModelWarmup.class);
    private final Optional<OllamaMemeExplainer> explainer;
    private final Optional<OllamaEmbeddingAdapter> embeddings;
    private final TaskExecutor executor;
    private Instant nextAttempt = Instant.MIN;
    private boolean running;

    PickModelWarmup(Optional<OllamaMemeExplainer> explainer, Optional<OllamaEmbeddingAdapter> embeddings,
                    @Qualifier("applicationTaskExecutor") TaskExecutor executor) {
        this.explainer = explainer;
        this.embeddings = embeddings;
        this.executor = executor;
    }

    @Override
    @EventListener(ApplicationReadyEvent.class)
    public synchronized void prepare() {
        if (running || Instant.now().isBefore(nextAttempt) || (embeddings.isEmpty() && explainer.isEmpty())) return;
        running = true;
        try {
            executor.execute(this::loadModels);
        } catch (RuntimeException e) {
            running = false;
            throw e;
        }
    }

    private void loadModels() {
        // Leave the search model loaded last if Ollama cannot keep both models in memory.
        boolean ready = true;
        try {
            if (explainer.isPresent()) ready = tryLoad(explainer.get()::preload, "explanation");
            if (embeddings.isPresent()) ready = tryLoad(embeddings.get()::preload, "embedding") && ready;
        } finally {
            synchronized (this) {
                nextAttempt = Instant.now().plus(ready ? Duration.ofMinutes(2) : Duration.ofSeconds(10));
                running = false;
            }
        }
    }

    private static boolean tryLoad(Runnable load, String role) {
        try {
            load.run();
            log.debug("Preloaded the {} model", role);
            return true;
        } catch (RuntimeException e) {
            log.warn("Could not preload the {} model: {}", role, e.getMessage());
            return false;
        }
    }
}
