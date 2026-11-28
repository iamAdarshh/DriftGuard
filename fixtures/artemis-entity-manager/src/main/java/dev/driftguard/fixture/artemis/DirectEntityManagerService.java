package dev.driftguard.fixture.artemis;

import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Service;

@Service
public class DirectEntityManagerService {
    public DirectEntityManagerService(EntityManager entityManager) {}
}
