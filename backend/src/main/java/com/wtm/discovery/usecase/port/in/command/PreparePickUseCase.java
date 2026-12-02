package com.wtm.discovery.usecase.port.in.command;

/** Starts best-effort preparation without submitting a situation or waiting for model loading. */
public interface PreparePickUseCase {
    void prepare();
}
