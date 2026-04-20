use super::types::RetrievalResult;

pub fn assemble_context(results: &RetrievalResult) -> String {
    let mut ctx = String::from("## RELEVANT CONTEXT\n\n");
    if results.documents.is_empty() {
        ctx.push_str("(No relevant documents found)\n");
    } else {
        for (doc, score) in results.documents.iter().zip(&results.scores) {
            ctx.push_str(&format!("**Relevance: {:.2}%**\n\n", score * 100.0));
            ctx.push_str(doc);
            ctx.push_str("\n\n---\n\n");
        }
    }
    ctx
}

/// Dot product of two L2-normalised vectors = cosine similarity.
#[inline]
pub fn cosine_sim(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() {
        return 0.0;
    }
    a.iter().zip(b.iter()).map(|(x, y)| x * y).sum()
}
