import { OrderRepository } from '@n8n/db';

export class RepositoryBackedService {
    repository = new OrderRepository();
}
