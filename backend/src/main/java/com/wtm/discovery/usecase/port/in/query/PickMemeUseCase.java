package com.wtm.discovery.usecase.port.in.query;

import java.util.function.Consumer;

public interface PickMemeUseCase {

    /**
     * @throws TooManyRequestsException when this person has asked too often in the last minute
     */
    default PickResult handle(Input input) {
        return handle(input, selection -> {});
    }

    /** Publishes the complete ranking before asking the model to explain the chosen meme. */
    PickResult handle(Input input, Consumer<PickResult> onSelection);

    /** @param userKey who is asking, for the rate limit */
    record Input(String userKey, String situation) {
    }
}
