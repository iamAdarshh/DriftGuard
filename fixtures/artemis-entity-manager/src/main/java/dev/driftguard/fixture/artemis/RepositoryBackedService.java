package dev.driftguard.fixture.artemis;

import dev.driftguard.fixture.artemis.repository.OrderRepository;
import org.springframework.stereotype.Service;

@Service
public class RepositoryBackedService {
    public RepositoryBackedService(OrderRepository repository) {}
}
